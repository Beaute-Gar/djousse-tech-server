'use strict';

const { normalizeMessageContent, jidNormalizedUser } = require('@whiskeysockets/baileys');
const { resolveSender, botIdentities } = require('../lib/sender');
const { getGroupMeta, bindInvalidation, isAdminOf } = require('../lib/group-cache');
const { getMode } = require('../lib/session-mode');
const { claim, sessionOwning } = require('../lib/dedupe');
const { gate, deniedText } = require('../lib/gate');
const { find: findCommand } = require('./command-handler');
const appConfig = require('../config/config');
const messageStyle = require('../utils/messageStyle');
const i18n = require('../lib/i18n');
const interactive = require('../lib/interactive');

const TTL = 120_000;
const sentIds = new Set(); // anti-boucle : IDs des messages envoyes par le bot
const handled = new Set(); // anti-doublon : un meme message n'est execute qu'une fois par session

const remember = (set, key) => {
  set.add(key);
  setTimeout(() => set.delete(key), TTL).unref();
};

const digitsOf = (j) => (j ? jidNormalizedUser(j) : '');
const digits = (j) => (j || '').split('@')[0].split(':')[0].replace(/\D/g, '');

/* Uniformisation centralisee : textes simples ET legendes de medias passent
   par le style officiel. Les blocs de code, URLs seules, codes a copier et
   messages deja cadres ne sont pas touches. Le media lui-meme n'est jamais
   modifie : seule sa legende textuelle est formatee. */
function styledText(value) {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  if (!text || text.length > 4000) return value;
  if (text.startsWith('╭') || text.includes('```')) return value;
  if (/^https?:\/\/\S+$/.test(text)) return value;
  if (/^(?:✅|❌|⚠️|ℹ️|⏳|🛡️|✔️)/u.test(text)) return value; // reponses courtes i18n : pas de cadre
  if (/^[A-Z0-9][A-Z0-9-]{3,31}$/.test(text)) return value; // codes a recopier
  return messageStyle.format(text);
}

function styleOutgoing(content) {
  if (!content || typeof content !== 'object' || Array.isArray(content)) return;
  if (content.noStyle || content.styleOff || content.__raw) return;
  if (typeof content.text === 'string') content.text = styledText(content.text);
  if (typeof content.caption === 'string') content.caption = styledText(content.caption);
}

// ─────────────────────────────────────────────────────────────────────────────
// Initialisation du socket et suivi des messages envoyes
// ─────────────────────────────────────────────────────────────────────────────
const STYLE_FLAG = Symbol.for('djousse.outboundStyle');

/* Installé sur TOUS les sockets, y compris pour les événements qui ne passent
   pas par onMessage (antidelete, bienvenue, départs, protections). Sans cela,
   seulement les réponses de commandes étaient stylées. */
function installOutboundStyle(sock) {
  if (!sock || sock[STYLE_FLAG]) return sock;
  try { sock[STYLE_FLAG] = true; } catch (e) { /* socket non extensible */ }
  const orig = sock.sendMessage.bind(sock);
  sock.sendMessage = async (...args) => {
    styleOutgoing(args[1]);
    return orig(...args);
  };
  return sock;
}

function trackSends(sock) {
  installOutboundStyle(sock);
  const orig = sock.sendMessage.bind(sock);
  sock.sendMessage = async (...args) => {
    const res = await orig(...args);
    const id = res?.key?.id;
    if (id) remember(sentIds, id);
    return res;
  };
}

// extraction du texte du message
function extractText(msg) {
  const c = normalizeMessageContent(msg.message) || {};
  return (c.conversation || c.extendedTextMessage?.text || c.imageMessage?.caption || c.videoMessage?.caption || '').trim();
}

/* Une seule invocation de commande : on fournit un socket "hybride" qui est
   a la fois le vrai socket (prototype) et le contexte de commande.
   Cela supprime l'ancien fallback qui re-excutait la commande avec un objet en
   premier argument : c'etait cette re-execution qui produisait
   `sock.sendMessage is not a function` dans menu.js:53 apres une erreur initiale. */
function makeCommandSocket(sock, ctx) {
  let hybrid;
  try { hybrid = Object.create(sock); }
  catch (e) { hybrid = Object.assign({}, sock); }
  Object.assign(hybrid, {
    sock: sock,
    client: sock,
    msg: ctx.msg,
    m: ctx.msg,
    sender: ctx.sender,
    from: ctx.from,
    chatJid: ctx.from,
    args: ctx.args,
    text: ctx.args.join(' '),
    reply: ctx.reply,
    meta: ctx.meta,
    isAdmin: ctx.isAdmin,
    isBotAdmin: ctx.isBotAdmin,
    isOwner: ctx.isOwner,
    isSessionOwner: ctx.isSessionOwner,
    sessionId: ctx.sessionId,
    mode: ctx.mode
  });
  return hybrid;
}

// ─────────────────────────────────────────────────────────────────────────────
// Ecouteur principal de messages entrants
// ─────────────────────────────────────────────────────────────────────────────
async function onMessage(sock, sessionId, msg, config = {}) {
  const find = config.findCommand || findCommand;   // injectables pour les tests
  const modeOf = config.modeOf || getMode;
  const prefix = config.prefix || appConfig.prefix || '.';

  // 1. Filtres de base
  if (!msg?.message || msg.key.remoteJid === 'status@broadcast') return;
  if (msg.message.protocolMessage) return;
  if (sentIds.has(msg.key.id)) return;
  const ts = Number(msg.messageTimestamp || 0);
  if (ts && Date.now() / 1000 - ts > 300) return; // tolérance de 5 minutes au démarrage / reconnexion
  let text = extractText(msg);
  if (!text.startsWith(prefix)) {
    // Clics boutons/listes WhatsApp : convertir l'id de reponse en commande
    // (.menu <cat> pour le menu interactif, .protection ... pour les boutons
    // de protection). Sans cela, un clic ne declenche rien du tout.
    try {
      const rid = interactive.extractReplyId(msg);
      if (rid) {
        const id = String(rid).trim();
        if (id.startsWith('menu:cat:')) text = prefix + 'menu ' + id.slice('menu:cat:'.length);
        else if (id.startsWith(prefix + 'menu')) text = id;
        else if (id === 'protection:all:on') text = prefix + 'protection on';
        else if (id === 'protection:all:off') text = prefix + 'protection off';
        else if (id.startsWith('protection:') && id.endsWith(':toggle')) text = prefix + 'protection ' + id.slice('protection:'.length, -':toggle'.length);
      }
    } catch (e) {}
  }
  msg.body = text;
  msg.text = text;
  // Pas de retour ici : les jeux (quiz, loup-garou...) interceptent aussi les
  // reponses SANS prefixe, apres les filtres d'identite/de mode ci-dessous.

  // 2. Identification de l'expediteur reel + mode de CETTE session
  const sender = resolveSender(sock, msg);
  const mode = modeOf(sessionId);
  const sessionNumber = digits(sessionId) || digits(sock?.user?.id) || '';

  // 2bis. Proprietaire d'une AUTRE session connectee : c'est elle qui traite.
  const ownerSession = sessionOwning(sender.ids);
  if (ownerSession && sessionNumber && ownerSession !== sessionNumber) {
    console.log(`[ROUTE] session=${sessionId} (${sessionNumber}) -> ${ownerSession} (${sender.ids.join(',')}) @ ${sender.chatJid}`);
    return;
  }
  // Le proprietaire peut etre annonce par WhatsApp sous un PN ou un LID : on
  // compare donc aussi aux identites reelles de CETTE session, sinon un message
  // envoye depuis l'appareil principal est ignore par le socket compagnon.
  const ownIds = botIdentities(sock);
  const isOwnIdentity = ownIds.some((id) => sender.ids.includes(id));
  const isSessionOwner = sender.isFromMe || ownerSession === sessionNumber || isOwnIdentity;
  const isOwner = isSessionOwner || (config.owners || [appConfig.ownerNumber]).includes(sender.number);

  // 3. .self : mode volontaire - protections activees pour cette session seulement
  if (mode === 'self' && !isSessionOwner) {
    console.log(`[MODE] session=${sessionId} mode=self ignore ${sender.number} @ ${sender.chatJid} ids=${sender.ids.join(',')}`);
    return;
  }

  // 4. Anti-doublon (meme message livre deux fois) puis verrou partage entre sessions.
  const dupKey = `${sessionId}:${sender.chatJid}:${msg.key.id}`;
  if (handled.has(dupKey)) return;
  remember(handled, dupKey);

  // Cles de repli : certaines sessions peuvent voir le meme evenement avec des
  // identifiants WhatsApp differents (PN / LID). On ajoute donc une empreinte
  // basee sur l'horodatage, le texte et l'expediteur normalise.
  const eventKeys = [];
  const eventTs = Number(msg.messageTimestamp || 0);
  if (eventTs && text) {
    for (const id of sender.ids) {
      const n = digits(id);
      if (n) eventKeys.push(`${sender.chatJid}:${eventTs}:${text}:${n}`);
    }
  }
  if (!claim(sender.chatJid, msg.key.id, sessionId, eventKeys)) return;

  // 4a. Jeux et automatismes : leurs reponses sont du texte simple (sans
  // prefixe), ils doivent donc voir chaque message AVANT le filtre commande.
  // Le dispatcher couvre quiz/loupgarou/modenuit ; actionverite est branche
  // separement. Retourne true = message consomme, on arrete tout.
  try {
    const jeux = require('../jeux');
    if (await jeux.handleMessage(sock, msg)) return;
  } catch (e) { console.error('[jeux] dispatch:', e && e.message); }
  try {
    const actionverite = require('../jeux/actionverite');
    if (await actionverite.handleMessage(sock, msg)) return;
  } catch (e) { console.error('[actionverite] dispatch:', e && e.message); }

  if (!text.startsWith(prefix)) return;

  // 4bis. Extraction du nom de commande et des arguments
  const body = text.slice(prefix.length).trim();
  if (!body) return;
  const [rawName, ...args] = body.split(/\s+/);
  const command = find(rawName);
  if (!command) {
    await sock.sendMessage(sender.chatJid, {
      text: i18n.t('errors.unknown_command', { prefix, command: rawName }),
      mentions: [sender.jid]
    }, { quoted: msg });
    return;
  }

  // 5. Statut admin (groupe uniquement, et seulement si necessaire)
  let meta = null, isAdmin = false, isBotAdmin = false;
  if (sender.isGroup && (command.adminOnly || command.botAdmin)) {
    meta = await getGroupMeta(sock, sender.chatJid);
    isAdmin = isAdminOf(meta, sender.ids);
    isBotAdmin = isAdminOf(meta, botIdentities(sock));
  }

  // 6. Decision centrale (gate)
  const decision = gate({ mode, isOwner, isGroup: sender.isGroup, isAdmin, isBotAdmin, cmd: command });
  console.log(`[CMD] session=${sessionId} mode=${mode} ${sender.number} @ ${sender.chatJid} → ${rawName} | ${decision.action}${decision.reason ? ':' + decision.reason : ''}`);

  const reply = (t, extra = {}) =>
    sock.sendMessage(sender.chatJid, { text: t, mentions: [sender.jid], ...extra }, { quoted: msg });

  if (decision.action === 'ignore') return;
  if (decision.action === 'deny') return reply(deniedText(decision.reason, sender.number));

  // 6bis. Réaction automatique contextuelle sur le message déclencheur de la commande
  const categoryEmojis = {
    general: '✨',
    groupe: '👥',
    protection: '🛡️',
    'sticker-media': '🖼️',
    outils: '🛠️',
    ia: '🤖',
    fun: '🎭',
    recherche: '🔍',
    owner: '👑',
    telechargement: '📥',
    jeux: '🎮',
    divers: '⚡'
  };

  const COMMAND_EMOJIS = {
    // General
    ping: '🏓',
    alive: '🟢',
    menu: '📜',
    help: '📜',
    aide: '📜',
    profil: '👤',
    profile: '👤',
    whois: '👤',
    repo: '📦',
    git: '📦',
    story: '📸',
    status: '📸',
    statut: '📸',
    device: '📱',
    info: 'ℹ️',
    getid: '🆔',

    // Groupe & Admin
    admins: '🛡️',
    admin: '🛡️',
    gcfullpp: '🖼️',
    groupinfo: 'ℹ️',
    infogroup: 'ℹ️',
    hidetag: '📢',
    tagall: '📢',
    tagadmin: '📢',
    members: '👥',
    invite: '🔗',
    link: '🔗',
    ban: '🚫',
    kick: '🚫',
    remove: '🚫',
    promote: '⭐',
    demote: '⬇️',
    lock: '🔒',
    unlock: '🔓',
    close: '🔒',
    open: '🔓',

    // Media & Sticker
    sticker: '🎨',
    stiker: '🎨',
    s: '🎨',
    blur: '🌫️',
    qc: '💬',
    quote: '💬',
    removebg: '✂️',
    nobg: '✂️',

    // Outils & Utils
    define: '📖',
    dict: '📖',
    fancy: '✨',
    style: '✨',
    font: '✨',
    fetch: '🌐',
    get: '🌐',
    genpass: '🔑',
    password: '🔑',
    npm: '📦',
    qrcode: '📲',
    qr: '📲',
    say: '🗣️',
    tts: '🗣️',
    shorturl: '🔗',
    tinyurl: '🔗',
    tr: '🌐',
    translate: '🌐',

    // IA
    ai: '🤖',
    gpt: '🤖',
    gemini: '🤖',
    analyze: '🧠',
    chat: '💬',

    // Fun & Jeux
    '8ball': '🎱',
    actionverite: '🎯',
    truthordare: '🎯',
    td: '🎯',
    couplepp: '👩‍❤️‍👨',
    couple: '👩‍❤️‍👨',
    emix: '😍',
    emoji: '😍',
    ephoto: '🎨',
    photofun: '🎨',
    waifu: '💖',
    lg: '🐺',
    loupgarou: '🐺',
    modenuit: '🌙',
    nightmode: '🌙',
    quiz: '❓',
    tictactoe: '❌',
    ttt: '❌',
    morpion: '❌',
    anime: '🌸',

    // Recherche
    forex: '💶',
    currency: '💶',
    githubstalk: '🐙',
    ghstalk: '🐙',
    news: '📰',
    promo: '🎟️',
    pronostic: '⚽',
    prono: '⚽',
    ticket: '🎟️',
    weather: '🌤️',
    meteo: '🌤️',

    // Owner
    alwaysonline: '🟢',
    anticall: '📞',
    autorecording: '🎙️',
    autotyping: '⌨️',
    fullpp: '🖼️',
    setpp: '🖼️',
    join: '🚪',
    public: '🔓',
    self: '🔒',
    updater: '🔄',
    update: '🔄',
    shutdown: '🔌',
    stop: '🔌',
    restart: '🔄',
    reboot: '🔄',
    setprefix: '⚙️',
    setowner: '👑',
    setbio: '✏️',
    setbotname: '🤖',
    unblock: '🔓',
    block: '🔒',
    sessions: '📱',

    // Telechargement
    ytmp3: '🎵',
    play: '🎵',
    song: '🎵',
    music: '🎵',
    ytmp4: '🎬',
    video: '🎬',
    tiktok: '📱',
    tt: '📱',
    facebook: '📘',
    fb: '📘',
    instagram: '📸',
    ig: '📸',
    twitter: '🐦',
    x: '🐦',
    spotify: '🎧',
    shazam: '🎧',
    apk: '📲',
    gdrive: '📂',
    mediafire: '📂',
    gitclone: '📦',
    lyrics: '🎙️',
    soundcloud: '☁️',

    // Protection
    addword: '⛔',
    removeword: '⛔',
    antibadword: '🛡️',
    antibot: '🛡️',
    anticontact: '🛡️',
    antidelete: '🛡️',
    antidocument: '🛡️',
    antiflood: '🛡️',
    antiforward: '🛡️',
    antilink: '🛡️',
    antilive: '🛡️',
    antimedia: '🛡️',
    antipoll: '🛡️',
    antispam: '🛡️',
    antistatus: '🛡️',
    antisticker: '🛡️',
    antitag: '🛡️',
    antivirtex: '🛡️',
    antivoice: '🛡️',
    blacklist: '🚫',
    whitelist: '✅',
    warn: '⚠️',
    resetwarn: '🧹',
    warnings: '⚠️',
    warnlimit: '⚠️',
    scamcheck: '🔍',

    // Divers
    afk: '💤',
    backup: '💾',
    bookmark: '📌',
    note: '📝',
    notes: '📝',
    pastebin: '📋',
    remind: '⏰',
    timer: '⏰',
    report: '🐛',
    bug: '🐛',
    save: '📌',
    stats: '📊',
    botstats: '📊',
    todo: '📝',
    task: '📝'
  };

  function resolveCommandReaction(cmd, name) {
    if (cmd && cmd.react) return cmd.react;
    if (cmd && cmd.reaction) return cmd.reaction;

    const clean = String(name || (cmd && cmd.name) || '').toLowerCase().replace(/^[!./#]+/, '').trim();
    if (COMMAND_EMOJIS[clean]) return COMMAND_EMOJIS[clean];

    if (cmd && Array.isArray(cmd.aliases)) {
      for (const alias of cmd.aliases) {
        const a = String(alias).toLowerCase().replace(/^[!./#]+/, '').trim();
        if (COMMAND_EMOJIS[a]) return COMMAND_EMOJIS[a];
      }
    }

    if (clean.includes('yt') || clean.includes('song') || clean.includes('play') || clean.includes('music') || clean.includes('audio')) return '🎵';
    if (clean.includes('video') || clean.includes('movie') || clean.includes('mp4')) return '🎬';
    if (clean.includes('down') || clean.includes('dl')) return '📥';
    if (clean.includes('ai') || clean.includes('gpt') || clean.includes('bot')) return '🤖';
    if (clean.includes('photo') || clean.includes('img') || clean.includes('pic')) return '🖼️';
    if (clean.includes('sticker') || clean.includes('stiker')) return '🎨';
    if (clean.includes('tag') || clean.includes('all')) return '📢';
    if (clean.includes('group') || clean.includes('gc')) return '👥';
    if (clean.includes('warn')) return '⚠️';
    if (clean.includes('anti')) return '🛡️';
    if (clean.includes('pass') || clean.includes('key')) return '🔑';
    if (clean.includes('link') || clean.includes('url')) return '🔗';
    if (clean.includes('game') || clean.includes('play')) return '🎮';

    return (cmd && categoryEmojis[cmd.category]) || '⚡';
  }

  const reactEmoji = resolveCommandReaction(command, rawName);

  try {
    if (msg.key && msg.key.remoteJid) {
      await sock.sendMessage(sender.chatJid, { react: { text: reactEmoji, key: msg.key } });
    }
  } catch (reactErr) {
    // Non-bloquant si la réaction échoue
  }

  // 7. Execution de la commande (une seule fois, quelle que soit sa signature)
  const ctx = { sender, msg, reply, meta, isAdmin, isBotAdmin, isOwner, isSessionOwner, sessionId, mode, from: sender.chatJid, args };
  try {
    const res = command.execute(makeCommandSocket(sock, ctx), msg, sender.chatJid, args, ctx);
    if (res && typeof res.then === 'function') await res;
  } catch (e) {
    try {
      if (msg.key && msg.key.remoteJid) {
        await sock.sendMessage(sender.chatJid, { react: { text: '❌', key: msg.key } });
      }
    } catch (_) {}

    // On journalise l'erreur REELLE : elle n'est plus masquee par un fallback.
    console.error(`[CMD] erreur dans ${rawName}:`, (e && e.stack) || e);
    try {
      await sock.sendMessage(sender.chatJid, {
        text: messageStyle.error([`Une erreur est survenue dans la commande ${prefix}${rawName}.`, (e && e.message) || '']),
        mentions: [sender.jid]
      }, { quoted: msg });
    } catch (sendErr) {
      console.error('[CMD] envoi du message d\'erreur impossible :', sendErr && sendErr.message);
    }
  }
}

function attachHandler(sock, sessionId, config) {
  if (sock.__djHandlerAttached) return; // evite un double branchement
  sock.__djHandlerAttached = true;
  trackSends(sock);
  bindInvalidation(sock);
  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const msg of messages) {
      try { await onMessage(sock, sessionId, msg, config); }
      catch (e) { console.error('[CMD] erreur:', e); }
    }
  });
}

// Alias pour compatibilite avec index.js qui attend handleMessage(sock, msg)
async function handleMessage(sock, msg) {
  const sessionId = (sock.user && sock.user.id) || msg.key.remoteJid;
  const config = { prefix: appConfig.prefix || '.', owners: [appConfig.ownerNumber] };
  await onMessage(sock, sessionId, msg, config);
}

module.exports = { attachHandler, onMessage, handleMessage, installOutboundStyle, styleOutgoing, makeCommandSocket };
