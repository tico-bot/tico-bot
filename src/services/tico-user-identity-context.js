'use strict';
const Usuario=require('../models/Usuario');
const {normalizarJidUsuario,resolveIdentityMappings,resolveCanonicalUserId}=require('../utils/identity');
const {GroupPanelError}=require('./tico-group-panel-access');
// Uma única resolução PN/LID verificada para agenda, conquistas e temporadas.
async function resolveVerifiedUserContext(raw,{User=Usuario,resolveMappings=resolveIdentityMappings,strict=false}={}){
 const id=normalizarJidUsuario(raw);if(!id)throw new GroupPanelError(403,'Identidade indisponível.');
 const mappings=await resolveMappings([id],{verifiedOnly:true,...(strict?{throwOnError:true}:{})});
 const aliases=[...new Set([id,...mappings.flatMap(m=>[m.pn,m.lid])].filter(Boolean))];
 const users=await User.find({idWhatsApp:{$in:aliases}}).select('idWhatsApp username email passwordHash banido botBloqueado').lean();
 const usersByJid=new Map(users.map(row=>[row.idWhatsApp,row]));
 const canonical=await resolveCanonicalUserId(id,{identityMappings:mappings,usersByJid,strict});
 return {id:canonical||id,aliases,raw:id};
}
module.exports={resolveVerifiedUserContext};
