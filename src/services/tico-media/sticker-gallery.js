'use strict';
const {createHash}=require('node:crypto');
const sharp=require('sharp');
const WebP=require('node-webpmux');
const StickerPack=require('../../models/StickerPack');
const GalleryAction=require('../../models/media/StickerGalleryAction');
const {normalizarJidUsuario}=require('../../utils/identity');
const {GroupPanelError,validGroupId}=require('../tico-group-panel-access');
const {detectSoundAudioFormat}=require('./sound-sticker');
const {VIDEO_STICKER_MAX_BYTES}=require('./video-policy');
const {createTicoStickerMessage}=require('./sticker-metadata');

const LIMITS=Object.freeze({group:30,personal:60,favorites:120,page:12,audio:512*1024});
const PERSONAL_PREFIX='personal:';
const META='nome categoria animada etiquetas colecao criadoPor autorPublico duracao usos visibilidade motivoRevisao createdAt updatedAt audioMime idGrupo';
const fail=(status,message)=>{throw new GroupPanelError(status,message);};
const validId=id=>typeof id==='string'&&/^[a-f0-9]{24}$/i.test(id);
function stickerName(value){const text=typeof value==='string'?value.trim().toLowerCase():'';return /^[a-z0-9_-]{1,20}$/u.test(text)?text:null;}
function personalScope(owner){const jid=normalizarJidUsuario(owner);if(!jid)fail(403,'Identidade indisponível.');return PERSONAL_PREFIX+jid;}
function bufferOf(value){if(!value)return null;if(Buffer.isBuffer(value))return value;if(value._bsontype==='Binary'&&typeof value.value==='function')return Buffer.from(value.value());if(value instanceof Uint8Array)return Buffer.from(value);return Buffer.from(value.buffer||value);}
function groupScope(group){if(!validGroupId(group))fail(400,'Grupo inválido.');return group;}
function categoryOf(value){if(value==null||value==='')return null;const category=stickerName(value);if(!category)fail(400,'Categoria inválida (até 20 letras, números, _ ou -).');return category;}
function slugOf(value){const name=stickerName(value);if(!name)fail(400,'Nome inválido (até 20 letras, números, _ ou -).');return name;}
function validateScope(scope){if(typeof scope!=='string'||(!scope.startsWith(PERSONAL_PREFIX)&&!validGroupId(scope)))fail(400,'Acervo inválido.');return scope;}
function normalizePage(value){return Math.max(1,Math.min(100,Number.parseInt(value,10)||1));}
function filterSearch(query={}) {
  const where={};
  if(query.q!=null&&query.q!==''){const q=String(query.q).trim().toLowerCase();if(validId(q))where._id=q;else {if(!stickerName(q))fail(400,'Pesquise por nome, categoria ou código.');const pattern=new RegExp(q);where.$or=[{nome:pattern},{categoria:pattern},{etiquetas:pattern}];}}
  if(query.category)where.categoria=categoryOf(query.category);
  if(query.sound==='yes')where.audioMime={$ne:null};else if(query.sound==='no')where.audioMime=null;
  if(query.type){
    if(!['animated','static'].includes(query.type))fail(400,'Tipo de figurinha inválido.');
    const animated=query.type==='animated';
    // Itens antigos sem áudio têm duração visual. Não inferir movimento pela faixa sonora.
    where.$and=[{$or:[{animada:animated},{animada:{$exists:false},audioMime:null,duracao:animated?{$gt:0}:{$in:[0,null]}}]}];
  }
  return where;
}
// Strip arbitrary metadata (including hidden EXIF) before persistence and public preview.
// Hash the canonical visual + audio, so renaming does not duplicate media in a scope.
async function prepareMedia(sticker,audioRaw=null,duration=0){
  const webp=bufferOf(sticker),audio=bufferOf(audioRaw);
  if(!webp||webp.length<12||webp.length>VIDEO_STICKER_MAX_BYTES||webp.toString('ascii',0,4)!=='RIFF'||webp.toString('ascii',8,12)!=='WEBP')fail(400,'Envie uma figurinha WebP válida de até 1 MB.');
  let clean,metadata;
  try {
    metadata=await sharp(webp,{animated:true,limitInputPixels:400*512*512}).metadata();
    if(!metadata.width||!metadata.height||metadata.width>512||(metadata.pageHeight||metadata.height)>512||(metadata.pages||1)>400)fail(400,'Dimensões de figurinha inválidas.');
    const image=new WebP.Image();await image.load(webp);image.exif=null;image.xmp=null;image.iccp=null;clean=await image.save(null);
  }catch(error){if(error instanceof GroupPanelError)throw error;fail(400,'Figurinha WebP inválida.');}
  if(clean.length>VIDEO_STICKER_MAX_BYTES-1024)fail(400,'A figurinha excede o limite após os metadados.');
  const audioMime=audio?detectSoundAudioFormat(audio):null;
  if(audio&&(!audioMime||audio.length>LIMITS.audio))fail(400,'Áudio de figurinha inválido ou acima do limite.');
  const visualSeconds=(metadata.delay||[]).reduce((a,b)=>a+b,0)/1000;
  const suppliedSeconds=Number(duration)||0;
  const seconds=Math.max(visualSeconds,suppliedSeconds);
  if(!Number.isFinite(seconds)||suppliedSeconds<0||seconds>25.25)fail(400,'A duração da figurinha excede o limite.');
  const hash=createHash('sha256').update(clean).update('\0').update(audio||Buffer.alloc(0)).digest('hex');
  return {animada:(metadata.pages||1)>1,webp:clean,audio,audioMime,duracao:seconds,hash};
}
function dto(item,owner,{admin=false,favorite=false}={}){
  const personal=String(item.idGrupo||'').startsWith(PERSONAL_PREFIX),mine=personal&&owner&&item.idGrupo===personalScope(owner);
  return {animated:item.animada??(item.audioMime?null:item.duracao>0),tags:item.etiquetas||[],
    ...(mine||!personal?{collection:item.colecao||''}:{}),id:String(item._id),name:item.nome,category:item.categoria||'',sound:Boolean(item.audioMime),duration:item.duracao||0,uses:item.usos||0,
    visibility:personal?(item.visibilidade||'private'):'group',own:Boolean(mine),favorite,createdAt:item.createdAt,updatedAt:item.updatedAt,
    ...(personal&&(item.visibilidade==='published'||mine||admin)?{author:item.autorPublico||'Criador'}:{}),
    ...(mine||admin?{reviewReason:item.motivoRevisao||null}:{})};
}
function createStickerGallery({Pack=StickerPack,Action=GalleryAction}={}){
  let indexes;
  async function ensureIndexes(){if(!indexes){indexes=Promise.all([Pack.createIndexes?.(),Action.createIndexes?.()]).catch(error=>{indexes=null;throw error;});}await indexes;}
  async function save({scope,name,category,sticker,audio,duration,owner,author,replace=false}){
    validateScope(scope);const nome=slugOf(name),categoria=categoryOf(category);await ensureIndexes();
    const media=await prepareMedia(sticker,audio,duration);
    const limit=scope.startsWith(PERSONAL_PREFIX)?LIMITS.personal:LIMITS.group;
    const existing=await Pack.findOne({idGrupo:scope,nome}).select('_id').lean();
    if(existing&&!replace)fail(409,'Já existe uma figurinha com este nome.');
    const duplicate=await Pack.findOne({idGrupo:scope,hash:media.hash,...(existing?{_id:{$ne:existing._id}}:{})}).select('_id nome').lean();
    if(duplicate)fail(409,'Esta mídia já está salva como '+duplicate.nome+'.');
    const fields={...media,...(existing&&replace&&categoria===null?{}:{categoria}),criadoPor:normalizarJidUsuario(owner)||null,autorPublico:typeof author==='string'?author.slice(0,30):null,visibilidade:'private',motivoRevisao:null,revisaoEm:null};
    if(existing){
      try{const result=await Pack.updateOne({_id:existing._id,idGrupo:scope},{$set:fields});if(!result.matchedCount)fail(409,'O acervo foi alterado. Atualize e tente novamente.');}catch(e){if(e.code===11000)fail(409,'Já existe uma figurinha igual.');throw e;}
      return {id:String(existing._id),updated:true};
    }
    // Slots únicos protegem o limite mesmo com duas instâncias. Documentos legados
    // não possuem slot; são contabilizados e reservam as primeiras posições.
    for(let attempt=0;attempt<limit+1;attempt++){
      const rows=await Pack.find({idGrupo:scope}).select('slot').limit(limit+1).lean();
      if(rows.length>=limit)fail(409,'O acervo atingiu o limite de '+limit+' figurinhas.');
      const legacy=rows.filter(row=>!Number.isInteger(row.slot)).length;
      const slots=new Set(rows.map(row=>row.slot));
      let slot=legacy;while(slot<limit&&slots.has(slot))slot++;
      if(slot>=limit)fail(409,'O acervo atingiu o limite de figurinhas.');
      try{const doc=await Pack.create({idGrupo:scope,nome,slot,...fields});return {id:String(doc._id),updated:false};}
      catch(e){if(e.code!==11000)throw e;
        if(e.keyPattern?.nome||e.keyPattern?.hash||await Pack.exists({idGrupo:scope,$or:[{nome},{hash:media.hash}]}))fail(409,'Nome ou mídia já existente.');
      }
    }
    fail(409,'O acervo foi alterado. Atualize e tente novamente.');
  }
  async function listScope(scope,query={},owner=null,{legacy=false}={}){
    const filter={idGrupo:validateScope(scope),...filterSearch(query)};
    if(legacy){return Pack.find(filter).select(META).sort({categoria:1,nome:1}).limit(LIMITS.group).lean();}
    if(query.collection)filter.colecao=slugOf(query.collection);
    const result=await list(filter,query,owner);
    result.collections=(await Pack.distinct('colecao',{idGrupo:scope})).filter(Boolean).sort();
    return result;
  }
  async function list(filter,query={},owner=null,{admin=false}={}){
    const page=normalizePage(query.page),sort=query.sort==='popular'?{usos:-1,_id:-1}:{updatedAt:-1,_id:-1};
    const where={$and:[filter,filterSearch(query)]};
    const [rows,total]=await Promise.all([Pack.find(where).select(META).sort(sort).skip((page-1)*LIMITS.page).limit(LIMITS.page).lean(),Pack.countDocuments(where)]);
    const favorites=owner&&!admin&&rows.length?await Action.find({owner,kind:'favorite',sticker:{$in:rows.map(r=>r._id)}}).select('sticker').lean():[];
    const ids=new Set(favorites.map(x=>String(x.sticker)));
    return {items:rows.map(row=>dto(row,owner,{admin,favorite:ids.has(String(row._id))})),total,page,pageSize:LIMITS.page};
  }
  function visibleFor(owner,group){return {$or:[{idGrupo:personalScope(owner)},{idGrupo:{$regex:'^personal:'},visibilidade:'published'},...(group?[{idGrupo:groupScope(group)}]:[])]};}
  async function getVisible(id,owner,group=null,{media=false,visualOnly=false}={}){
    if(!validId(id))fail(404,'Figurinha indisponível.');
    const item=await Pack.findOne({_id:id,...visibleFor(owner,group)}).select(media?META+' webp'+(visualOnly?'':' audio'):META).lean();
    if(!item)fail(404,'Figurinha indisponível.');
    return item;
  }
  async function listPublic(query,owner){return list({idGrupo:{$regex:'^personal:'},visibilidade:'published'},query,owner);}
  async function listFavorites(query,owner){
    const refs=await Action.find({owner,kind:'favorite'}).select('sticker').limit(LIMITS.favorites).lean();
    return list({_id:{$in:refs.map(r=>r.sticker)},...visibleFor(owner,null)},query,owner);
  }
  async function favorite(id,owner,enabled){
    if(!validId(id))fail(404,'Figurinha indisponível.');
    if(!enabled){await Action.deleteOne({owner,sticker:id,kind:'favorite'});return;}
    await ensureIndexes();await getVisible(id,owner);
    // Se uma limpeza anterior falhou, referências órfãs não consomem cota.
    const existingRefs=await Action.find({owner,kind:'favorite'}).select('_id sticker').limit(LIMITS.favorites).lean();
    if(existingRefs.length){const present=await Pack.find({_id:{$in:existingRefs.map(r=>r.sticker)}}).select('_id').lean();const ids=new Set(present.map(r=>String(r._id)));const gone=existingRefs.filter(r=>!ids.has(String(r.sticker))).map(r=>r._id);if(gone.length)await Action.deleteMany({owner,kind:'favorite',_id:{$in:gone}});}
    for(let attempt=0;attempt<=LIMITS.favorites;attempt++){
      const rows=await Action.find({owner,kind:'favorite'}).select('sticker slot').limit(LIMITS.favorites+1).lean();
      if(rows.some(r=>String(r.sticker)===id))return;
      if(rows.length>=LIMITS.favorites)fail(409,'Limite de favoritos atingido.');
      const taken=new Set(rows.map(r=>r.slot));let slot=rows.filter(r=>!Number.isInteger(r.slot)).length;while(taken.has(slot))slot++;
      if(slot>=LIMITS.favorites)fail(409,'Limite de favoritos atingido.');
      try{await Action.create({owner,sticker:id,kind:'favorite',slot});return;}catch(e){if(e.code!==11000)throw e;}
    }
    fail(409,'Favoritos atualizados por outra sessão. Tente novamente.');
  }
  async function organize(scope,{ids,collection}){
    validateScope(scope);
    if(!Array.isArray(ids)||!ids.length||ids.length>LIMITS.page||!ids.every(validId)||new Set(ids).size!==ids.length||typeof collection!=='string')fail(400,'Seleção inválida.');
    const where={idGrupo:scope,_id:{$in:ids}};
    const name=collection===''?null:slugOf(collection);
    if(await Pack.countDocuments(where)!==ids.length)fail(404,'Seleção indisponível neste acervo.');
    const result=await Pack.updateMany(where,name?{$set:{colecao:name}}:{$unset:{colecao:1}});
    if(result.matchedCount!==ids.length)fail(409,'O acervo mudou. Confira a seleção.');
    return {count:result.matchedCount};
  }
  async function edit(id,scope,{name,category,tags}){
    if(!validId(id))fail(404,'Figurinha indisponível.');
    const fields={nome:slugOf(name),categoria:categoryOf(category)};
    if(tags!==undefined){
      if(!Array.isArray(tags)||tags.length>5||tags.some(tag=>!stickerName(tag)))fail(400,'Use até cinco etiquetas de até 20 letras, números, _ ou -.');
      fields.etiquetas=[...new Set(tags.map(stickerName))];
    }
    if(scope.startsWith(PERSONAL_PREFIX))Object.assign(fields,{visibilidade:'private',motivoRevisao:null,revisaoEm:null});
    let result;try{result=await Pack.updateOne({_id:id,idGrupo:scope},{$set:fields});}catch(e){if(e.code===11000)fail(409,'Já existe uma figurinha com este nome.');throw e;}
    if(!result.matchedCount)fail(404,'Figurinha indisponível.');
  }
  async function remove(id,scope){
    if(!validId(id))fail(404,'Figurinha indisponível.');
    const result=await Pack.deleteOne({_id:id,idGrupo:scope});if(!result.deletedCount)fail(404,'Figurinha indisponível.');
    try{await Action.deleteMany({sticker:id});}catch(error){console.warn('[Galeria] Referências pendentes de limpeza:',String(error.code||error.name||'error'));}
  }
  async function removeNamed(scope,name){const item=await Pack.findOne({idGrupo:scope,nome:slugOf(name)}).select('_id').lean();if(!item)return false;await remove(String(item._id),scope);return true;}
  async function publish(id,owner,enabled,rights,author){
    if(!validId(id))fail(404,'Figurinha indisponível.');
    if(enabled&&rights!==true)fail(400,'Confirme os direitos de publicação.');
    const condition={_id:id,idGrupo:personalScope(owner),...(enabled?{visibilidade:{$in:['private','rejected']}}:{})};
    const result=await Pack.updateOne(condition,{$set:{visibilidade:enabled?'pending':'private',...(enabled&&author?{autorPublico:String(author).slice(0,30)}:{}),motivoRevisao:null,revisaoEm:null}});
    if(!result.matchedCount)fail(409,'Figurinha indisponível ou já em análise.');
  }
  async function report(id,owner,reason){
    if(!['rights','abuse','privacy','other'].includes(reason))fail(400,'Selecione um motivo.');
    await ensureIndexes();const item=await getVisible(id,owner);
    if(item.visibilidade!=='published'||item.idGrupo===personalScope(owner))fail(409,'A figurinha não pode ser denunciada.');
    try{await Action.create({owner,sticker:id,kind:'report',reason});}catch(e){if(e.code!==11000)throw e;}
    // Uma denúncia suspende a exposição até revisão humana. Sem punição automática da conta.
    await Pack.updateOne({_id:id,visibilidade:'published'},{$set:{visibilidade:'reported',motivoRevisao:reason,revisaoEm:null}});
  }
  async function moderate(id,decision,expected,reason='',revision){
    if(!validId(id)||!['published','rejected'].includes(decision)||!['pending','reported','published'].includes(expected))fail(400,'Decisão inválida.');
    if(decision==='published'&&expected==='published')fail(400,'Esta figurinha já foi publicada.');
    const reviewedAt=new Date(revision);if(!revision||!Number.isFinite(reviewedAt.getTime()))fail(400,'Atualize a revisão antes de decidir.');
    const result=await Pack.updateOne({_id:id,idGrupo:{$regex:'^personal:'},visibilidade:expected,updatedAt:reviewedAt},{$set:{visibilidade:decision,revisaoEm:new Date(),motivoRevisao:decision==='rejected'?String(reason||'Não aprovada.').trim().slice(0,160):null}});
    if(!result.matchedCount)fail(409,'O estado da figurinha mudou. Atualize a lista.');
    if(decision==='published')await Action.deleteMany({sticker:id,kind:'report'});
  }
  async function listReview(query){const status=['pending','reported','published','rejected'].includes(query.status)?query.status:null;return list({idGrupo:{$regex:'^personal:'},visibilidade:status||{$in:['pending','reported']}},query,null,{admin:true});}
  async function reviewMedia(id){if(!validId(id))fail(404,'Figurinha indisponível.');const row=await Pack.findOne({_id:id,idGrupo:{$regex:'^personal:'},visibilidade:{$in:['pending','reported','published','rejected']}}).select(META+' webp audio').lean();if(!row)fail(404,'Figurinha indisponível.');return row;}
  async function recordUse(item){if(item._id)await Pack.updateOne({_id:item._id},{$inc:{usos:1}});}
  async function withdrawAccount(owner){await Pack.updateMany({idGrupo:personalScope(owner),visibilidade:{$ne:'private'}},{$set:{visibilidade:'private',motivoRevisao:null,revisaoEm:null}});}
  async function getNamed(scope,name){return Pack.findOne({idGrupo:scope,nome:slugOf(name)}).lean();}
  return {save,listScope,listPublic,listFavorites,getVisible,favorite,organize,edit,remove,removeNamed,publish,report,moderate,listReview,reviewMedia,recordUse,getNamed,withdrawAccount};
}
async function deliverGallerySticker(sock,jid,item,quoted=null){
  const sticker=bufferOf(item.webp),audio=bufferOf(item.audio);
  if(!sticker)fail(404,'Mídia indisponível.');
  if(audio){const send=require('../../handlers/midia/audio-sticker').sendSoundSticker;return send(sock,quoted,jid,sticker,{buffer:audio,mimetype:item.audioMime},null,undefined,item.autorPublico||'Usuário');}
  return sock.sendMessage(jid,createTicoStickerMessage(sticker),quoted?{quoted}:undefined);
}
function mediaDto(item){return {sticker:{base64:bufferOf(item.webp).toString('base64'),mime:'image/webp'},audio:item.audio?{base64:bufferOf(item.audio).toString('base64'),mime:item.audioMime}:null};}
module.exports={LIMITS,META,stickerName,personalScope,groupScope,validId,bufferOf,filterSearch,prepareMedia,dto,createStickerGallery,deliverGallerySticker,mediaDto};
