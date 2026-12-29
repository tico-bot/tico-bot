'use strict';
const {TZ,agoraLocal,criarDataNoFuso,adicionarDiasDataLocal,parseDuracao,formatarDataHora}=require('../../utils/tempo');
const {fail}=require('./agenda-access');
const DAY=86400000,MIN=60000;
function parseLocal(value){
 if(typeof value!=='string')fail(400,'Informe a data e hora de Brasília.');
 const m=value.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})$/u);
 if(!m)fail(400,'Use data no formato AAAA-MM-DD HH:mm.');
 const [y,mo,d,h,mi]=m.slice(1).map(Number);
 if(h>23||mi>59||mo<1||mo>12||d<1||d>31)fail(400,'Data ou horário inválido.');
 const date=criarDataNoFuso(y,mo,d,h,mi);const local=agoraLocal(date);
 if(y!==local.ano||mo!==local.mes||d!==local.dia||h!==local.hora||mi!==local.minuto)fail(400,'Data ou horário inválido.');
 return date;
}
function dueDate(raw,now,maxDays=30){
 const date=parseLocal(raw);
 if(date.getTime()<now.getTime()+MIN-1000||date.getTime()>now.getTime()+maxDays*DAY)fail(400,'Escolha um horário entre um minuto e '+maxDays+' dias no futuro.');
 return date;
}
function recurrence(value,count,limit=30){
 const frequency=value||'none';if(!['none','daily','weekly'].includes(frequency))fail(400,'Recorrência inválida.');
 const remaining=frequency==='none'?1:Number(count);
 if(!Number.isInteger(remaining)||remaining<1||remaining>limit||(frequency!=='none'&&remaining<2))fail(400,'Informe de 2 a '+limit+' ocorrências.');
 return {recurrence:frequency,remaining};
}
function nextOccurrence(date,frequency){
 const local=agoraLocal(date),next=adicionarDiasDataLocal(local.iso,frequency==='weekly'?7:1),[y,m,d]=next.split('-').map(Number);
 const nextDate=criarDataNoFuso(y,m,d,local.hora,local.minuto,local.segundo);nextDate.setMilliseconds(new Date(date).getMilliseconds());return nextDate;
}
function nextFuture(date,frequency,remaining,now){
 let next=date,left=remaining;
 while(left>1&&frequency!=='none'){next=nextOccurrence(next,frequency);left--;if(next>now)return {quando:next,remaining:left};}
 return null;
}
function formatWhen(date){return formatarDataHora(date,{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'});}
function cleanText(raw,limit){if(typeof raw!=='string')fail(400,'Informe um texto válido.');const {normalizarMensagem}=require('../tico-vip-comunidade/mensagens-programadas-utils');const value=normalizarMensagem(raw,limit);if(!value)fail(400,'Informe um texto de até '+limit+' caracteres.');return value;}
module.exports={TZ,DAY,MIN,parseLocal,dueDate,recurrence,nextOccurrence,nextFuture,formatWhen,cleanText,parseDuracao};
