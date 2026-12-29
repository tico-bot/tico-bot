const cp=require('child_process'),fs=require('fs'),path=require('path');
const roots=['D:/Projects/Project/Bots/Tico-Bot','D:/Projects/Project/Web/Tico-Bot-Site','D:/Projects/Project/Web/tico-media-api'];
const secretPatterns=[/\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|sk-(?:proj-)?[A-Za-z0-9_-]{25,}|AIza[0-9A-Za-z_-]{35}|AKIA[0-9A-Z]{16})\b/,/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,/mongodb(?:\+srv)?:\/\/[^:\s]+:[^@\s]+@/i,/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{20,}\b/];
function git(root,args){return cp.execFileSync('git',['-c','core.safecrlf=false',...args],{cwd:root,encoding:'utf8',maxBuffer:64*1024*1024});}
for(const root of roots){
 if(git(root,['branch','--show-current']).trim()!=='main')throw Error('Unexpected branch '+root);
 const diff=git(root,['rev-list','--left-right','--count','HEAD...origin/main']).trim();if(!/^0\s+0$/.test(diff))throw Error('Branch not aligned '+root);
 git(root,['add','-A','--','.',' :(exclude).tmp-auth-timeouts.cjs'.trim()]);
 git(root,['diff','--cached','--check']);
 const paths=git(root,['diff','--cached','--name-only']).trim().split(/\r?\n/).filter(Boolean);
 if(paths.some(p=>/(^|\/)(?:\.env(?:\.|$)|node_modules\/|dist\/|\.tmp-auth-timeouts\.cjs|auth_info|session[s]?\/|credentials\.json|.*\.pem$|.*\.key$)/i.test(p)))throw Error('Disallowed staged path in '+root);
 const changes=git(root,['diff','--cached','--unified=0','--no-color']);
 const suspicious=changes.split(/\r?\n/).filter(l=>l.startsWith('+')&&!l.startsWith('+++')).filter(l=>secretPatterns.some(p=>p.test(l)));
 if(suspicious.length)throw Error('Potential secret patterns in '+root+' ('+suspicious.length+' additions); inspect safely');
 console.log(path.basename(root)+': '+paths.length+' staged files; secret pattern scan and diff check passed.');
 console.log(git(root,['diff','--cached','--stat']).trim().split(/\r?\n/).at(-1));
}