function getNivelInfo(xp) {
  const niveis = [
    { nivel: 1, xp: 0, nome: '🌱 Recém-saído do forno', titulo: 'Iniciante', emoji: '🌱' },
    { nivel: 2, xp: 50, nome: '💕 Apaixonado de verdade', titulo: 'Romântico', emoji: '💕' },
    { nivel: 3, xp: 150, nome: '💪 Sólido feito rocha', titulo: 'Sólido', emoji: '💪' },
    { nivel: 4, xp: 300, nome: '⭐ Veterano com calo', titulo: 'Veterano', emoji: '⭐' },
    { nivel: 5, xp: 500, nome: '🏆 Lenda viva', titulo: 'Lendário', emoji: '🏆' },
    { nivel: 6, xp: 800, nome: '👑 IMORTAL DO AMOR', titulo: 'Imortal', emoji: '👑' },
    { nivel: 7, xp: 1200, nome: '💎 DEUS DO RELACIONAMENTO', titulo: 'Divino', emoji: '💎' },
  ];
  let nivel = niveis[0];
  for (const n of niveis) if (xp >= n.xp) nivel = n;
  return nivel;
}

module.exports = { getNivelInfo };