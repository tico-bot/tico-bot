'use strict';

module.exports = async function dispatchMediaCommands(context, { matchPrefixCmd, extractPrefixArgs, alteradoresHandler, botPingHandler, matchCmd }) {
  const { sock, msg, jid, caption, cmdWord } = context;

  // ── PING E DIAGNÓSTICO DO BOT ─────────────────────────────────
  if (matchPrefixCmd(caption, 'ping', jid) && !extractPrefixArgs(caption, 'ping', jid)) {
    await botPingHandler.handleBotPing(sock, msg, jid);
    return true;
  }

  // ── ALTERADORES DE MÍDIA (voz/vídeo) ───────────────────────────
  // Precisa vir ANTES do intercept de acessórios de casal logo abaixo —
  // como esses comandos usam prefixo "." e não estavam em nenhuma lista de
  // exclusão, o intercept os capturava primeiro e eles nunca chegavam a
  // ser processados de verdade (por isso pareciam simplesmente não funcionar).
  if (matchCmd(cmdWord, 'videolento'))      { await alteradoresHandler.handleVideoLento(sock, msg, jid);     return true; }
  if (matchCmd(cmdWord, 'videorapido'))     { await alteradoresHandler.handleVideoRapido(sock, msg, jid);    return true; }
  if (matchCmd(cmdWord, 'videocontrario'))  { await alteradoresHandler.handleVideoContrario(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'reversevideo'))    { await alteradoresHandler.handleReverseVideo(sock, msg, jid);   return true; }
  if (matchCmd(cmdWord, 'audiolento'))      { await alteradoresHandler.handleAudioLento(sock, msg, jid);     return true; }
  if (matchCmd(cmdWord, 'audiorapido'))     { await alteradoresHandler.handleAudioRapido(sock, msg, jid);    return true; }
  if (matchCmd(cmdWord, 'grave'))           { await alteradoresHandler.handleGrave(sock, msg, jid);          return true; }
  if (matchCmd(cmdWord, 'esquilo'))         { await alteradoresHandler.handleEsquilo(sock, msg, jid);        return true; }
  if (matchCmd(cmdWord, 'bass'))            { await alteradoresHandler.handleBass(sock, msg, jid);           return true; }
  if (matchCmd(cmdWord, 'vozmenino'))       { await alteradoresHandler.handleVozMenino(sock, msg, jid);      return true; }
  if (matchCmd(cmdWord, 'vozgrossa'))       { await alteradoresHandler.handleVozGrossa(sock, msg, jid);      return true; }
  if (matchCmd(cmdWord, 'vozmulher'))       { await alteradoresHandler.handleVozMulher(sock, msg, jid);      return true; }
  if (matchCmd(cmdWord, 'audioreverse'))    { await alteradoresHandler.handleAudioReverse(sock, msg, jid);   return true; }
  if (matchCmd(cmdWord, 'vozrobo'))         { await alteradoresHandler.handleVozRobo(sock, msg, jid);        return true; }
  if (matchCmd(cmdWord, 'vozalien'))        { await alteradoresHandler.handleVozAlien(sock, msg, jid);       return true; }
  if (matchCmd(cmdWord, 'vozvelho'))        { await alteradoresHandler.handleVozVelho(sock, msg, jid);       return true; }
  if (matchCmd(cmdWord, 'vozcrianca'))      { await alteradoresHandler.handleVozCrianca(sock, msg, jid);     return true; }
  if (matchCmd(cmdWord, 'vozdemonio'))      { await alteradoresHandler.handleVozDemonio(sock, msg, jid);     return true; }
  if (matchCmd(cmdWord, 'eco'))             { await alteradoresHandler.handleEco(sock, msg, jid);            return true; }
  if (matchCmd(cmdWord, 'caverna'))         { await alteradoresHandler.handleCaverna(sock, msg, jid);        return true; }
  if (matchCmd(cmdWord, 'telefone'))        { await alteradoresHandler.handleTelefone(sock, msg, jid);       return true; }
  if (matchCmd(cmdWord, 'radio'))           { await alteradoresHandler.handleRadio(sock, msg, jid);          return true; }
  if (matchCmd(cmdWord, 'megafone'))        { await alteradoresHandler.handleMegafone(sock, msg, jid);       return true; }
  if (matchCmd(cmdWord, 'underwater'))      { await alteradoresHandler.handleUnderwater(sock, msg, jid);     return true; }
  if (matchCmd(cmdWord, 'videosemaudio'))  { await alteradoresHandler.handleVideoSemAudio(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'normalizaraudio')) { await alteradoresHandler.handleAudioNormalizar(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'limparaudio'))     { await alteradoresHandler.handleAudioLimpar(sock, msg, jid);     return true; }
  if (matchCmd(cmdWord, 'audiovolume'))     { await alteradoresHandler.handleAudioVolume(sock, msg, jid);     return true; }
  if (matchCmd(cmdWord, 'reverb'))          { await alteradoresHandler.handleAudioReverb(sock, msg, jid);     return true; }
  if (matchCmd(cmdWord, 'nightcore'))       { await alteradoresHandler.handleVozNightcore(sock, msg, jid);    return true; }
  if (matchCmd(cmdWord, 'graveprofundo'))   { await alteradoresHandler.handleGraveProfundo(sock, msg, jid); return true; }

  return false;
};
