'use strict';
const {normalizarJidUsuario,getParticipantJids,resolveIdentityAliases}=require('../../utils/identity');
const {isBotNumberBlocked}=require('../tico-security/bot-access-policy');
const {GroupPanelError,validGroupId,participantFor,createGroupPanelAccess}=require('../tico-group-panel-access');
const {getGroupAccessStatus}=require('../tico-group-access-policy');
const {hasUnrestrictedTicoAccess}=require('../../config/tico-access-users');
const GrupoConfig=require('../../models/GrupoConfig');

function createStickerAccountAuth(Usuario){
  return async(req,res,next)=>{
    if(!req.user?.idWhatsApp||req.user.tokenType!==undefined)throw new GroupPanelError(403,'Entre com sua conta para usar as ferramentas de figurinhas.');
    const account=await Usuario.findOne({idWhatsApp:req.user.idWhatsApp}).select('idWhatsApp nome displayName username passwordHash tokenVersion banido botBloqueado').lean();
    if(!account||account.banido||!account.username||!account.passwordHash||Number(account.tokenVersion||0)!==Number(req.user.tokenVersion||0))throw new GroupPanelError(403,'Esta conta não possui acesso.');
    const owner=normalizarJidUsuario(account.idWhatsApp);
    if(!owner)throw new GroupPanelError(403,'Identidade da conta indisponível.');
    req.studioAccount=account;req.studioOwner=owner;next();
  };
}
function stickerGroupAccess(getBotSock){return createGroupPanelAccess({getBotSock,loadConfig:jid=>GrupoConfig.findOne({idGrupo:jid}).lean()});}
async function authorizeStickerGroup(access,owner,jid,{write=false,send=false,getPlan=getGroupAccessStatus}={}){
  if(!validGroupId(jid))throw new GroupPanelError(400,'Grupo inválido.');
  const ctx=await access.authorize(owner,jid,write||send?'configure':'read');
  if(write||send){
    const verified=getParticipantJids(ctx.participant).filter(id=>participantFor(ctx.metadata,id)===ctx.participant);
    if(!hasUnrestrictedTicoAccess(verified)&&await getPlan(ctx.jid,{skipCache:true})!=='full')throw new GroupPanelError(403,'Este grupo precisa de acesso completo. O privado é gratuito.');
  }
  if(send&&ctx.metadata.announce&&!ctx.botAdmin)throw new GroupPanelError(409,'O grupo está fechado e o Tico não é administrador.');
  return ctx;
}
async function assertStickerSendAccess(req,Usuario,{resolveAliases=resolveIdentityAliases,checkBotBlocked=isBotNumberBlocked}={}){
  if(req.studioAccount.botBloqueado===true||await checkBotBlocked(Usuario,await resolveAliases([req.studioOwner],{verifiedOnly:true})))throw new GroupPanelError(403,'O envio pelo Tico está indisponível para esta conta.');
}
async function assertGalleryModerator(req,{resolveAliases=resolveIdentityAliases,configured=String(process.env.TICO_SUPPORT_OWNER_JID||'').trim(),fallback=require('../../handlers/financeiro/cobranca/config').ADMIN_JID}={}){
  const id=normalizarJidUsuario(req.admin?.idWhatsApp);
  if(!id)throw new GroupPanelError(403,'Acesso exclusivo do proprietário.');
  if(configured&&!/^\d+@(?:lid|s\.whatsapp\.net)$/u.test(configured))throw new GroupPanelError(503,'Proprietário não configurado corretamente.');
  const allowed=configured?id===normalizarJidUsuario(configured):(await resolveAliases([id],{verifiedOnly:true})).includes(normalizarJidUsuario(fallback));
  if(!allowed)throw new GroupPanelError(403,'Acesso exclusivo do proprietário.');
}
module.exports={createStickerAccountAuth,stickerGroupAccess,authorizeStickerGroup,assertStickerSendAccess,assertGalleryModerator};
