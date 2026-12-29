'use strict';
// Original vector artwork for Teralume. No external assets or network requests.
// Rebuild with: node src/scripts/generate-creature-art.cjs
const fs=require('node:fs/promises');
const path=require('node:path');
const sharp=require('sharp');
const {CATALOGO_ESPECIES}=require('../config/tico-creatures/catalogo');
const {FORMAS}=require('../config/tico-creatures/desenvolvimento');

const palettes={
 Chama:['#251827','#f68142','#fbc96c','#54282b'],
 Maré:['#102b3a','#31a6d0','#b8ecdf','#155774'],
 Flora:['#132d29','#65c783','#d3eb9c','#356949'],
 Pulso:['#27243e','#f7c650','#fff0a9','#8e69d2'],
 Sombra:['#1c203b','#9a8ce3','#c8f3ed','#4c446d'],
 Rocha:['#2c272c','#caa57e','#f1d8ab','#65546b'],
};
const P=(d,f='url(#skin)',extra='')=>'<path d="'+d+'" fill="'+f+'" '+extra+'/>';
const E=(x,y,rx,ry,f='url(#skin)',extra='')=>'<ellipse cx="'+x+'" cy="'+y+'" rx="'+rx+'" ry="'+ry+'" fill="'+f+'" '+extra+'/>';
const C=(x,y,r,f,extra='')=>'<circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="'+f+'" '+extra+'/>';
const line=(d,color='#24293b',width=5)=>'<path d="'+d+'" fill="none" stroke="'+color+'" stroke-width="'+width+'" stroke-linecap="round" stroke-linejoin="round"/>';
const eye=(x,y,r=12)=>C(x,y,r,'#172337','stroke="#e9f7e9" stroke-width="2"')+C(x-3,y-4,3.5,'#fff','stroke="none"');
const sparkle=(x,y,s=10)=>P('M'+x+' '+(y-s)+'l3 '+(s-3)+' '+(s-3)+' 3 -'+(s-3)+' 3 -3 '+(s-3)+' -3 -'+(s-3)+' -'+(s-3)+' -3 '+(s-3)+' -3Z','#f4e7b5','stroke="none"');
const art={
 tc_chama_cendril:()=>[
 P('M166 275 Q93 270 88 216 Q129 251 156 205 L206 230Z','url(#dark)'),
 E(248,266,102,72,'url(#skin)'),P('M181 276 Q162 328 190 341 L215 334 224 277Z','url(#dark)'),P('M288 278 Q307 327 333 327 L343 309 326 267Z','url(#dark)'),
 P('M174 226 L194 187 220 218 245 178 275 214 298 188 312 241Z','#f6a64e'),P('M191 216 L213 191 215 225 243 201 253 227Z','#ffe8a5','stroke="none"'),
 E(316,221,69,57,'url(#skin)'),P('M327 230 Q381 222 386 247 Q376 265 331 269Z','#e4a065'),P('M238 237 Q224 255 236 274 L258 252 M269 228 Q259 246 274 266 L294 242','none','stroke="#58323c" stroke-width="8"'),
 eye(337,215,14),C(370,242,3,'#422c3d','stroke="none"'),line('M347 255 Q360 260 371 252','#402b36',4)
 ].join(''),
 tc_chama_fulgorim:()=>[
 P('M242 218 Q129 95 77 124 Q56 161 103 220 Q66 254 118 300 Q175 315 236 267Z','url(#wing)'),
 P('M270 218 Q383 95 435 124 Q456 161 409 220 Q446 254 394 300 Q337 315 276 267Z','url(#wing)'),
 P('M135 145 Q165 192 230 235 Q169 214 106 219 M377 145 Q347 192 282 235 Q343 214 406 219','none','stroke="#fcdb9d" stroke-width="6"'),
 P('M99 270 Q167 279 232 250 M413 270 Q345 279 280 250','none','stroke="#a85048" stroke-width="5"'),
 E(256,260,37,92,'url(#dark)'),E(256,200,47,44,'url(#skin)'),line('M238 173 Q204 131 187 150 M274 173 Q308 131 325 150','#52323d',8),
 C(187,150,8,'#ffd88b'),C(325,150,8,'#ffd88b'),eye(239,198,11),eye(273,198,11),line('M246 218 Q256 224 266 218'),
 P('M237 254 Q256 271 275 254 L269 291 Q256 305 243 291Z','#fde1a4'),sparkle(117,102,12),sparkle(400,92,9)
 ].join(''),
 tc_mare_lutrim:()=>[
 P('M175 277 Q105 285 99 230 Q72 250 107 300 Q142 335 191 309Z','url(#dark)'),
 E(250,269,105,72,'url(#skin)'),P('M198 283 Q181 318 191 337 Q215 349 237 319Z','#4e9baf'),P('M284 281 Q304 326 327 326 Q347 314 330 290Z','#4e9baf'),
 E(307,209,63,58,'url(#skin)'),C(273,166,18,'url(#dark)'),C(344,166,18,'url(#dark)'),
 E(307,260,59,42,'#b8e2d5'),E(306,231,41,29,'#ddf3d8'),E(307,222,13,9,'#233949'),eye(285,201,11),eye(329,201,11),line('M306 231 Q286 245 282 237 M306 231 Q326 245 330 237','#344b50',4),
 P('M142 320 Q201 345 259 327 Q310 313 385 330','none','stroke="#8ce0d8" stroke-width="6"'),C(389,178,12,'none','stroke="#b4e9e3" stroke-width="4"'),C(409,211,7,'none','stroke="#b4e9e3" stroke-width="3"')
 ].join(''),
 tc_mare_nacoral:()=>[
 P('M165 253 Q109 236 98 192 Q65 176 74 146 Q99 127 119 170 L137 146 Q169 171 149 198 L184 237Z','url(#skin)'),
 P('M347 253 Q403 236 414 192 Q447 176 438 146 Q413 127 393 170 L375 146 Q343 171 363 198 L328 237Z','url(#skin)'),
 P('M178 265 L119 300 105 330 159 318 202 288 M221 282 L189 338 176 346 218 343 244 304 M334 265 L393 300 407 330 353 318 310 288 M291 282 L323 338 336 346 294 343 268 304','url(#dark)'),
 P('M145 250 Q161 145 256 147 Q351 145 367 250 Q348 293 256 309 Q164 293 145 250Z','url(#skin)'),
 P('M159 233 Q187 181 256 177 Q325 181 353 233 L330 254 256 220 182 254Z','#e7aa98'),
 P('M205 177 Q185 131 209 115 L233 158 256 103 280 158 303 115 Q326 131 307 177Z','#f4b29b'),
 E(256,258,70,38,'#d7e4c0'),eye(229,252,12),eye(283,252,12),line('M247 270 Q256 278 265 270','#555969',4)
 ].join(''),
 tc_flora_brotillo:()=>[
 E(248,269,91,76,'url(#skin)'),P('M182 286 Q155 323 172 342 L205 337 217 295Z','url(#dark)'),P('M279 289 Q291 331 319 341 L341 329 318 285Z','url(#dark)'),
 P('M220 192 Q165 104 127 140 Q106 180 185 231Z','url(#skin)'),P('M292 192 Q347 104 385 140 Q406 180 327 231Z','url(#skin)'),
 P('M195 188 Q149 137 140 157 Q139 180 186 209Z','#d6ec9d'),P('M317 188 Q363 137 372 157 Q373 180 326 209Z','#d6ec9d'),
 E(256,219,78,63,'url(#skin)'),E(256,249,44,32,'#e5efb0'),P('M256 169 Q237 110 194 110 Q190 151 247 169 Q260 116 303 105 Q324 158 256 169Z','#8cf0a5'),
 line('M256 169 L256 141','#345a43',5),eye(228,215,13),eye(284,215,13),P('M246 242 Q256 234 266 242 L256 251Z','#4d7b62'),line('M247 255 Q256 260 265 255','#536a48',4)
 ].join(''),
 tc_flora_musgato:()=>[
 P('M175 280 Q64 307 87 222 Q111 156 157 189 Q178 208 147 239 Q134 270 183 248Z','url(#dark)'),
 P('M91 236 Q103 199 147 200 L147 218 132 225 131 254 106 264Z','#72bc83'),
 E(251,273,109,66,'url(#skin)'),P('M194 286 L177 340 212 341 231 292 M289 291 L295 337 333 335 324 283','url(#dark)'),
 P('M266 192 L265 134 312 175 349 130 371 207Z','url(#skin)'),
 E(315,228,69,59,'url(#skin)'),P('M274 179 L276 154 299 180 M341 177 L351 154 358 185','#bad897','stroke="none"'),
 eye(296,224,13),eye(342,224,13),P('M313 241 L327 241 320 249Z','#455548'),line('M320 249 Q312 259 305 254 M320 249 Q328 259 335 254','#3d5547',4),
 P('M186 239 Q199 209 219 244 Q234 209 251 240 Q266 213 282 244Z','#b5dc93'),
 C(126,215,11,'#f8df9a'),C(126,215,4,'#a36ac1','stroke="none"'),C(210,234,9,'#f4a6b1')
 ].join(''),
 tc_pulso_zuneco:()=>[
 P('M180 278 Q105 302 91 248 Q84 214 119 205 Q145 201 145 228 Q142 249 123 241 Q144 275 208 258Z','#b7a0eb'),
 E(256,273,83,79,'url(#skin)'),P('M194 278 Q157 318 191 342 L221 335 236 293 M278 293 Q298 343 329 332 L340 315 311 273','url(#dark)'),
 P('M219 194 Q171 66 204 82 Q238 90 253 184 M285 194 Q328 65 350 98 Q366 136 311 209','url(#skin)'),
 P('M206 108 Q216 125 228 174 M338 117 Q327 149 311 179','none','stroke="#9f72d1" stroke-width="12"'),
 E(262,222,73,62,'url(#skin)'),E(262,260,41,30,'#d6ebe3'),eye(235,218,13),eye(289,218,13),
 P('M252 244 L272 244 262 255Z','#614e67'),line('M250 262 Q262 270 274 262','#5b4d62',4),
 P('M184 265 L217 253 207 273 227 270 203 301 207 280 187 286Z','#fff0aa','stroke="none"'),P('M300 269 L331 251 322 274 342 271 318 305 320 282Z','#fff0aa','stroke="none"')
 ].join(''),
 tc_pulso_raiapisco:()=>[
 P('M236 214 Q151 125 87 154 L109 247 167 270 219 267Z','url(#wing)'),P('M276 214 Q361 125 425 154 L403 247 345 270 293 267Z','url(#wing)'),
 line('M101 166 L221 247 M117 233 L220 254 M411 166 L291 247 M395 233 L292 254','#694b94',5),
 P('M250 286 Q217 331 263 346 L296 322 327 359 344 334 313 291Z','url(#dark)'),
 E(256,261,57,89,'url(#skin)'),P('M200 212 L188 161 229 181 256 142 283 181 324 161 312 212Z','#f5c56b'),
 E(256,216,63,53,'url(#skin)'),E(256,246,41,24,'#f9e8a7'),eye(231,211,12),eye(281,211,12),line('M244 243 Q256 250 268 243','#5e536b',5),P('M262 266 L245 294 263 294 250 322 280 285 262 286Z','#fdf5bc','stroke="none"'),sparkle(105,116,11),sparkle(408,118,11)
 ].join(''),
 tc_sombra_nimbreu:()=>[
 P('M187 278 Q82 290 106 230 Q133 180 187 242Z','url(#dark)'),
 E(249,272,94,71,'url(#skin)'),P('M187 291 L168 331 207 334 228 299 M285 294 L304 338 342 332 321 287','url(#dark)'),
 P('M241 200 L227 121 Q262 151 277 178 L320 170 Q345 139 370 133 L360 211Z','url(#skin)'),
 E(306,226,68,59,'url(#skin)'),P('M237 205 Q215 224 231 260 L257 250 264 275 292 262 310 281 336 260 361 267 382 234Z','#b0a5df'),
 E(306,227,50,37,'#766fa9'),eye(284,221,12),eye(328,221,12),P('M298 239 L314 239 306 247Z','#364267'),
 P('M75 326 Q149 299 207 326 Q272 348 337 321 Q399 301 450 323','none','stroke="#a393dc" stroke-width="8" opacity=".65"'),P('M98 350 Q145 335 205 350 Q280 370 394 344','none','stroke="#a393dc" stroke-width="5" opacity=".45"')
 ].join(''),
 tc_sombra_umbravox:()=>[
 P('M211 280 Q103 274 75 185 Q111 195 139 163 Q147 221 199 218 L245 244Z','url(#dark)'),
 P('M115 199 Q72 180 81 151 Q107 167 137 158 M115 242 Q67 236 52 211 L91 209Z','#9a8ce3','opacity=".65" stroke="none"'),
 E(250,270,89,76,'url(#skin)'),P('M186 285 L176 338 209 343 232 291 M278 286 L306 339 337 328 321 272','url(#dark)'),
 P('M245 197 L229 109 283 168 302 164 350 109 354 198Z','url(#dark)'),P('M248 144 L268 179 251 180 M332 146 L323 178 340 175','#b8c5e6'),
 E(300,217,61,55,'url(#skin)'),P('M251 230 L299 268 349 229 Q341 266 299 282 Q259 268 251 230Z','#d2e4df'),
 P('M285 197 L299 182 313 197 299 213Z','#9ae8e0','stroke="none"'),
 eye(277,218,12),eye(322,218,12),E(299,248,11,8,'#273149'),line('M299 256 L299 264'),
 P('M205 262 L220 248 235 264 220 278Z','#99e8e2','stroke="none"'),sparkle(113,116,12),sparkle(397,126,10),C(73,244,6,'#b4b8f2','stroke="none"'),C(55,187,4,'#b4b8f2','stroke="none"')
 ].join(''),
 tc_rocha_pedrux:()=>[
 P('M150 268 Q94 251 88 284 Q137 303 172 288Z','url(#dark)'),
 E(244,267,106,67,'url(#skin)'),P('M179 287 Q164 323 185 338 L215 333 224 289 M283 289 Q306 333 335 326 L341 309 321 282','url(#dark)'),
 P('M138 251 Q145 172 224 164 Q302 151 337 233 L311 267 181 285Z','url(#dark)'),
 P('M154 222 Q167 183 202 193 L223 228 205 265 170 255Z','url(#skin)'),P('M210 189 Q235 168 254 183 L278 215 256 251 224 230Z','url(#skin)'),P('M270 181 Q310 188 323 227 L295 252 266 239 282 214Z','url(#skin)'),
 E(328,251,55,44,'#d1a987'),P('M351 243 L397 254 356 274Z','#b69b83'),E(384,255,10,7,'#443b43'),P('M301 217 L302 186 Q329 187 328 225Z','#b9a084'),eye(345,244,11),line('M355 266 Q366 269 375 264','#655242',4)
 ].join(''),
 tc_rocha_geodino:()=>[
 P('M190 235 L111 196 98 213 178 258 M187 269 L98 280 104 301 192 294 M216 304 L158 337 174 354 239 316 M322 235 L401 196 414 213 334 258 M325 269 L414 280 408 301 320 294 M296 304 L354 337 338 354 273 316','url(#dark)'),
 E(256,274,96,82,'url(#dark)'),P('M176 253 Q173 183 230 173 L249 230 251 337 Q188 323 176 253Z','url(#skin)'),P('M336 253 Q339 183 282 173 L263 230 261 337 Q324 323 336 253Z','url(#skin)'),
 P('M197 212 L216 140 244 180 255 108 279 174 302 137 324 215 285 238 228 238Z','#c8b7e9'),
 P('M216 140 L244 180 228 218 197 212Z','#9b8bbc'),P('M255 108 L279 174 256 233 244 180Z','#e2d8ec'),P('M302 137 L324 215 285 238 279 174Z','#a49bcf'),
 E(256,188,52,36,'url(#skin)'),eye(236,189,10),eye(276,189,10),line('M249 208 Q256 213 263 208'),line('M228 160 Q202 124 190 136 M284 160 Q310 124 322 136','#796582',6),
 P('M194 264 L227 278 213 308 190 291Z','#b8a6d0'),P('M318 264 L285 278 299 308 322 291Z','#b8a6d0')
 ].join('')
};

const decorForma={
 'cendril-brasalto':()=>P('M174 225 Q153 185 183 143 Q184 183 207 188 Q211 143 240 114 Q239 166 270 185 L271 220Z','#ff9650')+P('M193 208 Q185 185 203 169 L215 193 Q228 166 239 153 L249 209Z','#ffe7a2','stroke="none"'),
 'cendril-carvaguarda':()=>P('M156 235 L170 199 209 193 238 226 223 265 185 273Z','#574759')+P('M170 199 L209 193 205 232 185 273 156 235Z','#8b6970')+line('M205 232 L238 226','#bfa6a3',4),
 'fulgorim-auraflame':()=>P('M100 174 Q55 143 57 101 Q84 126 116 117 L158 162Z','#fcd484')+P('M412 174 Q457 143 455 101 Q428 126 396 117 L354 162Z','#fcd484'),
 'lutrim-correntim':()=>P('M160 287 Q92 290 62 252 Q96 259 108 221 Q120 247 160 245Z','#8ce0d8')+line('M70 277 Q113 315 156 301','#d0f8e7',5),
 'nacoral-coralume':()=>P('M230 158 L208 110 219 84 239 111 252 152 268 99 285 82 297 111 280 158Z','#f7c6ae')+C(251,131,7,'#fff2be'),
 'brotillo-folhaviva':()=>P('M256 174 Q188 122 175 94 Q239 75 262 145 Q281 77 342 96 Q317 150 256 174Z','#a3ea92')+line('M256 166 L256 135','#386b53',5),
 'musgato-bosquim':()=>P('M220 235 Q202 189 220 160 Q234 193 251 198 Q255 166 278 149 L281 226Z','#65c783')+C(238,202,11,'#f4cc95')+C(270,183,9,'#efafc3'),
 'zuneco-estalume':()=>P('M148 255 L122 217 152 224 143 191 181 227 172 250Z','#c6ebe3')+P('M320 271 L348 229 358 248 388 222 369 269Z','#d5edfa'),
 'raiapisco-fulgoraz':()=>P('M98 147 Q65 159 60 224 L103 245 132 220Z','#fdeca6')+P('M414 147 Q447 159 452 224 L409 245 380 220Z','#fdeca6')+line('M88 173 L104 232 M424 173 L408 232','#8469bc',4),
 'nimbreu-nevoar':()=>P('M177 275 Q85 264 67 212 Q97 222 126 202 Q142 246 193 247Z','#bfb8e5')+P('M99 291 Q60 278 58 254 Q99 268 145 260Z','#a9b4e4','opacity=".75"'),
 'pedrux-rochamar':()=>P('M155 215 L175 163 206 157 224 199 206 226Z','#e3c3a6')+P('M229 198 L242 148 270 163 286 207 256 224Z','#b19caa'),
 'geodino-prismal':()=>P('M211 160 L199 99 228 116 251 148 L256 65 280 111 297 148 318 99 329 160 256 189Z','#e4d5f3')+P('M256 65 L280 111 256 189 251 148Z','#b1a2db')
};

function svg(especie,forma=null){
 const [bg,accent,light,dark]=especie.speciesId === 'tc_pulso_zuneco' ? ['#20283e','#72b9bf','#ecf4d4','#676aa6'] : palettes[especie.affinity];
 const subject=art[especie.speciesId];
 if(!subject)throw Error('Missing artwork '+especie.speciesId);
 return '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512" style="--glow:'+light+'"><defs>'+
 '<radialGradient id="bg"><stop stop-color="'+dark+'"/><stop offset="1" stop-color="'+bg+'"/></radialGradient>'+
 '<linearGradient id="skin" x1="0" y1="0" x2=".85" y2="1"><stop stop-color="'+light+'"/><stop offset=".67" stop-color="'+accent+'"/><stop offset="1" stop-color="'+dark+'"/></linearGradient>'+
 '<linearGradient id="dark" x2="1" y2="1"><stop stop-color="'+accent+'"/><stop offset="1" stop-color="'+dark+'"/></linearGradient>'+
 '<linearGradient id="wing" x2="1" y2="1"><stop stop-color="'+light+'"/><stop offset=".6" stop-color="'+accent+'"/><stop offset="1" stop-color="'+dark+'"/></linearGradient>'+
 '</defs><rect width="512" height="512" rx="30" fill="url(#bg)"/><rect x="18" y="18" width="476" height="476" rx="24" fill="none" stroke="'+accent+'" stroke-opacity=".35" stroke-width="2"/>'+
 '<circle cx="256" cy="244" r="166" fill="'+accent+'" opacity=".11"/><circle cx="256" cy="244" r="179" fill="none" stroke="'+accent+'" stroke-width="2" stroke-opacity=".45" stroke-dasharray="3 10"/>'+
 '<path d="M80 371 Q256 313 432 371 Q256 432 80 371Z" fill="'+dark+'" opacity=".6"/><ellipse cx="256" cy="372" rx="126" ry="18" fill="#101725" opacity=".55"/>'+
 (forma?'<circle cx="256" cy="234" r="179" fill="none" stroke="'+light+'" stroke-width="5" stroke-opacity=".65" stroke-dasharray="28 10"/><path d="M256 35l12 20-12 20-12-20Z" fill="'+light+'"/>':'')+
 '<g stroke="#202738" stroke-width="6" stroke-linejoin="round" stroke-linecap="round">'+subject()+(forma&&decorForma[forma.id]?decorForma[forma.id]():'')+'</g>'+
 '<g fill="'+light+'" opacity=".8"><path d="M61 94l4 13 13 4-13 4-4 13-4-13-13-4 13-4Z"/><path d="M442 343l3 9 9 3-9 3-3 9-3-9-9-3 9-3Z"/></g>'+
 '<path d="M50 415H462" stroke="'+accent+'" stroke-opacity=".5"/><text x="48" y="446" fill="'+light+'" font-family="Arial,sans-serif" font-size="14" font-weight="bold" letter-spacing="3">TERALUME · '+String(especie.catalogNumber).padStart(2,'0')+'</text>'+
 '<text x="48" y="477" fill="#f8f9ed" font-family="Arial,sans-serif" font-size="30" font-weight="bold">'+ (forma?forma.nome:especie.name)+'</text><text x="464" y="477" text-anchor="end" fill="'+light+'" font-family="Arial,sans-serif" font-size="15" font-weight="bold">'+especie.affinity.toUpperCase()+'</text></svg>';
}
async function main(){
 const dir=path.resolve(__dirname,'../../image/Creatures');
 await fs.mkdir(dir,{recursive:true});
 for(const e of CATALOGO_ESPECIES){
  const data=await sharp(Buffer.from(svg(e))).png({compressionLevel:9}).toBuffer();
  await fs.writeFile(path.join(dir,e.speciesId+'.png'),data);
 }
 for(const form of FORMAS){const e=CATALOGO_ESPECIES.find(x=>x.speciesId===form.speciesId);await fs.writeFile(path.join(dir,form.assetKey),await sharp(Buffer.from(svg(e,form))).png({compressionLevel:9}).toBuffer());}
 console.log('Original illustrations:',CATALOGO_ESPECIES.length,'Forms:',FORMAS.length);
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1});
module.exports={svg};
