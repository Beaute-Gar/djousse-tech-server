'use strict';
const style = require('../../config/style');

const TRUTHS = [
  'Quel est ton plus grand secret que personne dans ce groupe ne connaît ?',
  'Quel est ton plus grand regret de cette année ?',
  'Si tu pouvais échanger ta vie avec quelqu\'un d\'autre pour une journée, qui ce serait ?',
  'Quelle est la pire bêtise que tu aies faite pendant ton enfance ?',
  'Avez-vous déjà menti pour éviter de sortir avec un ami ?',
  'Quel est le rêve le plus étrange que tu aies jamais fait ?',
  'Quelle est la chose la plus embarrassante dans ton historique de recherche ?'
];

const DARES = [
  'Envoie un message vocal de 10 secondes en chantant dans ce groupe !',
  'Change ton nom d\'utilisateur WhatsApp en "Fan N°1 de DJOUSSE TECH MD" pendant 1 heure !',
  'Envoie le 5ème sticker de ta collection récente sans réfléchir.',
  'Fais un compliment sincère aux 3 derniers membres ayant parlé dans ce groupe.',
  'Envoie un selfie drôle ou grimaçant dans le groupe !',
  'Raconte une blague et si personne ne rit, envoie un emoji drôle.'
];

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

module.exports = {
  name: 'truthordare',
  aliases: ['truth', 'dare', 'verite', 'action'],
  category: 'fun',
  description: 'Jeu d\'Action ou Vérité en groupe',
  async execute(sock, m, from, args, ctx) {
    const rawCmd = (args[0] || '').toLowerCase();
    const isDare = rawCmd === 'dare' || rawCmd === 'action';

    const choice = isDare ? pick(DARES) : pick(TRUTHS);
    const title = isDare ? '🔥 ACTION OU DÉFI' : '🤫 VÉRITÉ';

    const lines = [
      `🎯 Joueur : @${ctx.sender.number}`,
      '',
      `👉 ${choice}`,
      '',
      '💬 Répondez directement ou réalisez le défi dans le groupe !'
    ];

      const text = style.box(`${title} - DJOUSSE TECH MD`, lines);
    await sock.sendMessage(from, { text, mentions: [ctx.sender.jid] });
  }
};
