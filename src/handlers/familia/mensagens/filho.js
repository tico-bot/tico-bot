'use strict';

const { limitarAtributo } = require('../../../services/familia/estado-filho');

function formatarIdade(idade) {
  const anos = Math.max(0, Math.floor(Number(idade) || 0));
  if (anos === 0) return 'menos de 1 ano';
  return anos === 1 ? '1 ano' : anos + ' anos';
}

function formatarBarraStatus(valor, tamanho = 8) {
  const limite = Number.isFinite(Number(tamanho))
    ? Math.max(1, Math.floor(Number(tamanho)))
    : 8;
  const normalizado = limitarAtributo(valor, 0);
  const preenchido = Math.round((normalizado / 100) * limite);
  const vazio = limite - preenchido;
  return '[' + '█'.repeat(preenchido) + '░'.repeat(vazio) + '] ' + normalizado + '%';
}

function obterEmojiSexo(sexo) {
  if (sexo === 'menino') return '👦';
  if (sexo === 'menina') return '👧';
  return '🧑';
}

module.exports = {
  formatarIdade,
  formatarBarraStatus,
  obterEmojiSexo,
};
