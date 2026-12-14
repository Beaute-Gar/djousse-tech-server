'use strict';
const style = require('../../config/style');
const https = require('https');

function getJson(url) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return getJson(res.headers.location).then(resolve).catch(reject);
      }
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(body.trim().replace(/^\uFEFF/, ''))); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

module.exports = {
  name: 'couplepp',
  aliases: ['couple', 'ppcouple'],
  category: 'fun',
  description: 'Envoie deux photos de couple aléatoires',
  async execute(sock, m, from) {
    try {
      const fallbackCouples = [
        { male: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=500', female: 'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=500' },
        { male: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=500', female: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=500' },
        { male: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=500', female: 'https://images.unsplash.com/photo-1438761681033-6461ffad8d80?w=500' },
        { male: 'https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?w=500', female: 'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=500' }
      ];

      let maleUrl = '';
      let femaleUrl = '';

      try {
        const res = await getJson('https://raw.githubusercontent.com/KazumaDevs/Kazuma-MD/main/lib/database/couple.json').catch(() => null);
        if (Array.isArray(res) && res.length > 0) {
          const item = res[Math.floor(Math.random() * res.length)];
          maleUrl = item.male || item.avatar1;
          femaleUrl = item.female || item.avatar2;
        }
      } catch (_) {}

      if (!maleUrl || !femaleUrl) {
        const pair = fallbackCouples[Math.floor(Math.random() * fallbackCouples.length)];
        maleUrl = pair.male;
        femaleUrl = pair.female;
      }

      await sock.sendMessage(from, { image: { url: maleUrl }, caption: style.renderSuccess([style.tSuccess('commands.cmd_114')]) }, { quoted: m });
      await sock.sendMessage(from, { image: { url: femaleUrl }, caption: style.renderSuccess(['Couple (Fille) 2/2']) }, { quoted: m });
    } catch (e) {
      await sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_131') + e.message]) }, { quoted: m });
    }
  }
};
