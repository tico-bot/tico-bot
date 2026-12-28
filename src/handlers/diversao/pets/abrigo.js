'use strict';

const path          = require('path');
const Usuario       = require(path.join(__dirname, '..', '..', '..', 'models', 'Usuario'));
const CarteiraGrupo = require(path.join(__dirname, '..', '..', '..', 'models', 'CarteiraGrupo'));
const { resolverJidCarteira, getCarteira } = require(path.join(__dirname, '..', '..', '..', 'utils', 'carteira'));
const { resolveDisplayName } = require('../../../utils/identity');
const { logError } = require('../../../utils/logging');
const { normalizarNomeComando } = require('../../../utils/commandItem');
const { ABRIGO_TEMPO_MAXIMO_MS, filtroAbrigoDoGrupo, limparPetsExpiradosDoAbrigo } = require('../../../utils/petShelter');

const { getPersonagem, replyWithPetImage, RARITY_EMOJI, getUserId, reply, getHumor } = require('./comum');
const { petCache, petParaObjeto, mesmaIdentidadePet, getPet, addPetToCollection } = require('./persistencia');
const { formatarTempo } = require('./cooldowns');

// handleAbrigo — !abrigo deixar / !abrigo <nome> pegar
async function handleAbrigo(sock, msg, jid, caption = '') {
  if (!jid?.endsWith('@g.us')) {
    return reply(sock, jid, msg, '⚠️ O abrigo de personagens só pode ser usado em grupos.');
  }

  const userId = await getUserId(msg, jid);
  if (!userId) return;

  const prefixMatch = caption.match(/^([!.,/])/);
  const prefix = prefixMatch ? prefixMatch[1] : '!';

  const args = caption
    .replace(/^[!.,/]?(?:abrigo|shelter)\s*/i, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map(s => s.toLowerCase());

  try {
    await Promise.all([
      limparPetsExpiradosDoAbrigo(CarteiraGrupo),
      limparPetsExpiradosDoAbrigo(Usuario), // limpa apenas registros globais antigos, ainda não migrados
    ]);
  } catch (err) {
    logError('abrigo', err, 'Falha ao expirar personagens antigos');
    return reply(sock, jid, msg, '⚠️ Não foi possível atualizar o abrigo agora. Tente novamente!');
  }

  // ── !abrigo migrar — trazer o antigo abrigo global para este grupo ─────────
  if (args[0] === 'migrar') {
    let legado;
    try {
      legado = await Usuario.findOne({
        idWhatsApp: userId,
        'petShelter.isSheltered': true,
        'petShelter.shelteredPet.name': { $exists: true },
      }).select('petShelter').lean();
    } catch (err) {
      console.error('[abrigo:migrar] Erro ao buscar abrigo legado:', err);
      return reply(sock, jid, msg, '❌ Não foi possível consultar seu abrigo antigo. Tente novamente!');
    }

    const petLegado = legado?.petShelter?.shelteredPet;
    if (!petLegado?.name) {
      return reply(sock, jid, msg, 'ℹ️ Você não tem personagem guardado no abrigo antigo para migrar.');
    }

    const leftAtLegado = legado.petShelter.leftAt ? new Date(legado.petShelter.leftAt) : new Date();
    if (!Number.isFinite(leftAtLegado.getTime()) || Date.now() - leftAtLegado.getTime() >= ABRIGO_TEMPO_MAXIMO_MS) {
      await Usuario.findOneAndUpdate(
        { idWhatsApp: userId, 'petShelter.isSheltered': true, 'petShelter.shelteredPet.name': petLegado.name },
        { $set: { 'petShelter.isSheltered': false, 'petShelter.shelteredPet': null, 'petShelter.leftAt': null } }
      );
      return reply(sock, jid, msg, '⌛ Seu personagem do abrigo antigo já ultrapassou os 20 minutos e expirou.');
    }

    let carteira;
    try {
      carteira = await getCarteira(userId, jid);
    } catch (err) {
      console.error('[abrigo:migrar] Erro ao resolver carteira do grupo:', err);
      return reply(sock, jid, msg, '❌ Não foi possível abrir a carteira deste grupo. Tente novamente!');
    }

    if (carteira?.pet?.name) {
      return reply(sock, jid, msg, `⚠️ Você já tem *${carteira.pet.name}* ativo neste grupo. Use *${prefix}abrigo deixar* ou libere-o antes de migrar.`);
    }
    if (carteira?.petShelter?.isSheltered && carteira.petShelter.shelteredPet?.name) {
      return reply(sock, jid, msg, `⚠️ Você já tem *${carteira.petShelter.shelteredPet.name}* no abrigo deste grupo.`);
    }

    let retiradoDoLegado;
    try {
      retiradoDoLegado = await Usuario.findOneAndUpdate(
        {
          idWhatsApp: userId,
          'petShelter.isSheltered': true,
          'petShelter.shelteredPet.name': petLegado.name,
          'petShelter.leftAt': legado.petShelter.leftAt ?? null,
        },
        { $set: { 'petShelter.isSheltered': false, 'petShelter.shelteredPet': null, 'petShelter.leftAt': null } },
        { returnDocument: 'after' }
      );
    } catch (err) {
      console.error('[abrigo:migrar] Erro ao reservar personagem antigo:', err);
      return reply(sock, jid, msg, '❌ Não foi possível reservar seu personagem antigo. Tente novamente!');
    }

    if (!retiradoDoLegado) {
      return reply(sock, jid, msg, '⚠️ Seu abrigo antigo foi alterado por outra ação. Consulte novamente.');
    }

    try {
      const salvo = await CarteiraGrupo.findOneAndUpdate(
        {
          _id: carteira._id,
          idGrupo: jid,
          'pet.name': { $in: [null, ''] },
          'petShelter.isSheltered': { $ne: true },
        },
        {
          $set: {
            petShelter: {
              isSheltered: true,
              shelteredPet: petLegado,
              leftAt: leftAtLegado,
            },
          },
        },
        { returnDocument: 'after' }
      );
      if (!salvo) throw new Error('A carteira do grupo mudou durante a migração.');
    } catch (err) {
      console.error('[abrigo:migrar] Erro ao salvar personagem no grupo:', err);
      await Usuario.findOneAndUpdate(
        { idWhatsApp: userId, 'petShelter.isSheltered': false, 'petShelter.shelteredPet': null },
        { $set: { petShelter: legado.petShelter } }
      ).catch(rollbackError => console.error('[abrigo:migrar] Falha ao restaurar o abrigo antigo:', rollbackError));
      return reply(sock, jid, msg, '❌ Não foi possível migrar o personagem. O abrigo antigo foi restaurado; tente novamente.');
    }

    return reply(sock, jid, msg,
      `✅ *PERSONAGEM MIGRADO!*\n\n` +
      `🐾 *${petLegado.name}* agora está no abrigo deste grupo.\n` +
      `⏳ O prazo original de 20 minutos foi preservado.\n\n` +
      `Use *${prefix}abrigo* para consultar ou *${prefix}abrigo ${petLegado.name.includes(' ') ? `\"${petLegado.name}\"` : petLegado.name} pegar* para resgatar.`
    );
  }

  // ── !abrigo deixar ───────────────────────────────────────────────────────────
  if (args[0] === 'deixar') {
    let pet;
    try {
      pet = await getPet(userId, jid);
    } catch (err) {
      console.error('[abrigo:deixar] Erro ao buscar pet:', err);
      return reply(sock, jid, msg, '❌ Erro interno ao buscar seu personagem. Tente novamente!');
    }

    if (!pet?.name) {
      return reply(sock, jid, msg,
        `⚠️ Você não tem um pet para deixar no abrigo.\n_Capture um com *${prefix}capturar*!_`
      );
    }

    let carteira;
    try {
      carteira = await getCarteira(userId, jid);
      pet = petParaObjeto(carteira?.pet) ?? pet;
    } catch (err) {
      console.error('[abrigo:deixar] Erro ao resolver carteira do grupo:', err);
      return reply(sock, jid, msg, '❌ Erro interno ao verificar seu abrigo. Tente novamente!');
    }

    if (carteira?.petShelter?.isSheltered && carteira.petShelter.shelteredPet?.name) {
      const nomePetAbrigo = carteira.petShelter.shelteredPet.name;
      const nomeCmdResgatar = nomePetAbrigo.includes(' ') ? `"${nomePetAbrigo}"` : nomePetAbrigo;
      return reply(sock, jid, msg,
        `⚠️ Você já tem *${nomePetAbrigo}* no abrigo deste grupo!\n\n` +
        `_Resgate-o primeiro com: *${prefix}abrigo ${nomeCmdResgatar} pegar*_`
      );
    }

    try {
      const petsRestantes = Array.from(carteira.pets || [])
        .map(petParaObjeto)
        .filter(p => p?.name && !mesmaIdentidadePet(p, pet));
      const resultado = await CarteiraGrupo.findOneAndUpdate(
        {
          _id: carteira._id,
          idGrupo: jid,
          'pet.name': pet.name,
          'petShelter.isSheltered': { $ne: true },
        },
        {
          $set: {
            pet: petsRestantes[0] || null,
            pets: petsRestantes,
            petShelter: {
              isSheltered: true,
              shelteredPet: pet,
              leftAt: new Date(),
            },
          },
        },
        { returnDocument: 'after' }
      );

      if (!resultado) {
        return reply(sock, jid, msg, '⚠️ Seu personagem mudou enquanto era enviado ao abrigo. Consulte *!statuspet* e tente novamente.');
      }
      petCache.delete(`${userId}:${jid}`);
    } catch (err) {
      console.error('[abrigo:deixar] Erro ao salvar no abrigo do grupo:', err);
      return reply(sock, jid, msg, '❌ Erro interno ao enviar pet ao abrigo. Tente novamente!');
    }

    const def = getPersonagem(pet);
    const re  = RARITY_EMOJI[pet.rarity] ?? '⭐';
    const nomeCmdPegar = pet.name.includes(' ') ? `"${pet.name}"` : pet.name;

    return reply(sock, jid, msg,
      `🏥 *PET ENVIADO AO ABRIGO!*\n\n` +
      `${def.emoji} *${pet.name}* ${re} (${pet.rarity ?? '?'})\n` +
      `🏆 Nível *${pet.level ?? 1}* | ✨ XP *${pet.xp ?? 0}*\n` +
      `😊 Felicidade *${pet.happiness ?? 0}%* | ⚡ Energia *${pet.energy ?? 0}%* | 🍽️ Fome *${pet.fullness ?? 0}%*\n\n` +
      `📋 Para ver o abrigo: *${prefix}abrigo*\n` +
      `🔄 Para resgatar: *${prefix}abrigo ${nomeCmdPegar} pegar*\n\n` +
      `💡 _Qualquer pessoa pode adotá-lo nos próximos 20 minutos. Depois disso, ele será removido do abrigo._`
    );
  }

  // ── !abrigo <nome> pegar ─────────────────────────────────────────────────────
  if (args.length >= 2 && args[args.length - 1] === 'pegar') {
    // Reconstrói o nome preservando capitalização original (antes do .toLowerCase())
    const nomeBusca = caption
      .replace(/^[!.,/]?(?:abrigo|shelter)\s*/i, '')
      .trim()
      .replace(/\s+pegar$/i, '')
      .trim()
      .replace(/^['"]|['"]$/g, '')
      .trim();

    let alvo;
    try {
      const candidatos = await CarteiraGrupo.find(filtroAbrigoDoGrupo(jid))
        .select('idWhatsApp petShelter')
        .lean();
      const normalizarNome = normalizarNomeComando;
      const exatos = candidatos.filter(c => normalizarNome(c.petShelter?.shelteredPet?.name) === normalizarNome(nomeBusca));
      const parciais = candidatos.filter(c => normalizarNome(c.petShelter?.shelteredPet?.name).includes(normalizarNome(nomeBusca)));
      alvo = exatos[0] || (parciais.length === 1 ? parciais[0] : null);
      if (!exatos.length && parciais.length > 1) {
        return reply(sock, jid, msg, `⚠️ Há mais de um personagem parecido com *${nomeBusca}*. Informe o nome completo que aparece em *!abrigo*.`);
      }
    } catch (err) {
      console.error('[abrigo:pegar] Erro ao buscar no banco:', err);
      return reply(sock, jid, msg, '❌ Erro interno ao buscar no abrigo. Tente novamente!');
    }

    if (!alvo?.petShelter?.shelteredPet) {
      // Lista os pets disponíveis para ajudar o usuário
      let sugestoes = '';
      try {
        const disponiveis = await CarteiraGrupo.find(filtroAbrigoDoGrupo(jid))
          .select('petShelter.shelteredPet.name petShelter.shelteredPet.type petShelter.shelteredPet.rarity')
          .lean();
        const nomes = disponiveis
          .map(u => {
            const p = u.petShelter?.shelteredPet;
            if (!p?.name) return null;
            const def = getPersonagem(p);
            const re  = RARITY_EMOJI[p.rarity] ?? '⭐';
            return `${def.emoji} *${p.name}* ${re}`;
          })
          .filter(Boolean);
        if (nomes.length) {
          sugestoes = `\n\n🐾 *Pets disponíveis no abrigo:*\n${nomes.map(n => `• ${n}`).join('\n')}`;
        }
      } catch (error) {
        logError('abrigo', error, 'Falha ao carregar sugestões de pets do abrigo');
      }

      return reply(sock, jid, msg,
        `❌ Nenhum pet com o nome "*${nomeBusca}*" encontrado no abrigo.\n` +
        `_Verifique o nome exato — use o nome que aparece na lista._` +
        sugestoes +
        `\n\nVer lista completa: *${prefix}abrigo*`
      );
    }

    // Adoção acrescenta à coleção; o personagem ativo atual não é substituído.
    try { await getCarteira(userId, jid); }
    catch (err) {
      console.error('[abrigo:pegar] Erro ao buscar carteira do adotante:', err);
      return reply(sock, jid, msg, '❌ Erro interno. Tente novamente!');
    }

    const petAdotado   = alvo.petShelter.shelteredPet;
    const donoOriginal = alvo.idWhatsApp;
    const donoResolvido = await resolverJidCarteira(donoOriginal, jid);
    const ehSeuProprio = donoResolvido === userId;

    // Trava otimista: marca como não-sheltered antes de salvar no adotante
    // para evitar adoções duplas simultâneas
    let liberou;
    try {
      liberou = await CarteiraGrupo.findOneAndUpdate(
        {
          _id: alvo._id,
          ...filtroAbrigoDoGrupo(jid),
          'petShelter.shelteredPet.name': petAdotado.name,
        },
        {
          $set: {
            petShelter: {
              isSheltered: false,
              shelteredPet: null,
              leftAt: null,
            },
          },
        },
        { returnDocument: 'after' }
      );
    } catch (err) {
      console.error('[abrigo:pegar] Erro ao liberar pet do abrigo:', err);
      return reply(sock, jid, msg, '❌ Erro interno ao liberar o pet do abrigo. Tente novamente!');
    }

    if (!liberou) {
      return reply(sock, jid, msg,
        `⚠️ *${petAdotado.name}* já foi adotado por outra pessoa agora mesmo!\n\n` +
        `Ver lista atualizada: *${prefix}abrigo*`
      );
    }

    try {
      await addPetToCollection(userId, jid, petAdotado, { activateIfEmpty: true });
    } catch (err) {
      console.error('[abrigo:pegar] Erro ao salvar pet adotado:', err);
      // Rollback: restaura o pet no abrigo do dono original se falhar ao salvar no adotante
      try {
        await CarteiraGrupo.findOneAndUpdate(
          { _id: alvo._id, idGrupo: jid, 'petShelter.isSheltered': false },
          {
            $set: {
              petShelter: {
                isSheltered: true,
                shelteredPet: petAdotado,
                leftAt: alvo.petShelter.leftAt,
              },
            },
          }
        );
      } catch (rbErr) {
        console.error('[abrigo:pegar] Erro no rollback:', rbErr);
      }
      return reply(sock, jid, msg, '❌ Erro interno ao adotar o pet. Tente novamente!');
    }

    const def = getPersonagem(petAdotado);
    const re = RARITY_EMOJI[petAdotado.rarity] ?? '⭐';
    const nomeDono = ehSeuProprio
      ? ''
      : await resolveDisplayName(donoOriginal, sock, {}, { fallback: 'um membro' });
    const dono = ehSeuProprio ? '_era seu próprio pet_' : '_de *' + nomeDono + '*_';

    return replyWithPetImage(sock, jid, msg, petAdotado,
        `🎉 *ADOÇÃO CONCLUÍDA!*\n\n` +
        `${def.emoji} *${petAdotado.name}* ${re} (${petAdotado.rarity ?? '?'})\n` +
        `🏆 Nível *${petAdotado.level ?? 1}* | ✨ XP *${petAdotado.xp ?? 0}*\n` +
        `😊 Felicidade *${petAdotado.happiness ?? 0}%* | ⚡ Energia *${petAdotado.energy ?? 0}%*\n` +
        `${dono}\n\n` +
        `O personagem foi adicionado à sua coleção. Use *${prefix}petselecionar ${petAdotado.name.includes(' ') ? `\"${petAdotado.name}\"` : petAdotado.name}* para ativá-lo; *${prefix}statuspet* mostra o personagem ativo.`,
      { context: 'abrigo' }
    );
  }

  // ── !abrigo (listagem) ───────────────────────────────────────────────────────
  try {
    const lista = await CarteiraGrupo.find(filtroAbrigoDoGrupo(jid))
      .select('idWhatsApp petShelter')
      .lean();

    // Filtra entradas inválidas (sem pet ou sem nome)
    const validos = lista.filter(u => u.petShelter?.shelteredPet?.name);

    if (!validos.length) {
      return reply(sock, jid, msg,
        `🏥 *ABRIGO DE PETS*\n\n` +
        `😔 O abrigo está vazio no momento!\n\n` +
        `💡 Deixe seu pet com: *${prefix}abrigo deixar*\n` +
        `_Tinha um personagem no abrigo antigo? Use *${prefix}abrigo migrar* neste grupo._`
      );
    }

    // Ordena: pet do próprio usuário aparece primeiro
    validos.sort((a, b) => {
      if (a.idWhatsApp === userId) return -1;
      if (b.idWhatsApp === userId) return 1;
      return 0;
    });

    let texto = '🏥 *ABRIGO DE PETS DESTE GRUPO* — ' + validos.length + ' pet(s)\n⏳ Permanência máxima: *20 minutos*\n━━━━━━━━━━━━━━━━━━\n\n';

    for (const [i, u] of validos.entries()) {
      const p = u.petShelter.shelteredPet;
      const def = getPersonagem(p);
      const re = RARITY_EMOJI[p.rarity] ?? '⭐';
      const humor = getHumor(p);
      const ehSeu = u.idWhatsApp === userId;
      const nomeDono = ehSeu ? '' : await resolveDisplayName(u.idWhatsApp, sock, {}, { fallback: 'membro' });
      const dono = ehSeu ? ' *(seu)*' : ' _de *' + nomeDono + '*_';

      // Tempo no abrigo
      let tempoAbrigo = '';
      if (u.petShelter?.leftAt) {
        const diffMs = Date.now() - new Date(u.petShelter.leftAt).getTime();
        tempoAbrigo = ` • ⏳ ${formatarTempo(diffMs)} no abrigo`;
      }

      texto += `${i + 1}. ${def.emoji} *${p.name}* ${re}${dono}${tempoAbrigo}\n`;
      texto += `   └ 🏆 Nível *${p.level ?? 1}* | 😊 *${p.happiness ?? 0}%* | ⚡ *${p.energy ?? 0}%* | 🍽️ *${p.fullness ?? 0}%*\n`;
      texto += `   └ ${humor}\n`;
      texto += `   └ 📋 _${prefix}abrigo ${p.name.includes(' ') ? `"${p.name}"` : p.name} pegar_\n\n`;
    }

    texto += `━━━━━━━━━━━━━━━━━━\n`;
    texto += `🔄 *Adotar:* _${prefix}abrigo <nome exato> pegar_\n`;
    texto += `📤 *Deixar seu personagem:* _${prefix}abrigo deixar_`;

    return reply(sock, jid, msg, texto);
  } catch (err) {
    console.error('[abrigo:listar] Erro ao carregar lista:', err);
    return reply(sock, jid, msg, '⚠️ Erro ao carregar o abrigo. Tente novamente!');
  }
}

// Stub de compatibilidade
async function handleAdoptarPet(sock, msg, jid, caption = '') {
  const prefixMatch = caption?.match(/^([!.,/])/);
  const prefix = prefixMatch ? prefixMatch[1] : '!';
  return reply(sock, jid, msg, `⚠️ Use *${prefix}abrigo <nome> pegar* para adotar um personagem do abrigo!`);
}

module.exports = { handleAbrigo, handleAdoptarPet };
