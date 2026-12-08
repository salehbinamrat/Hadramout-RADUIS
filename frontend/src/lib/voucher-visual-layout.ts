// P20a: non-persistent preview geometry in physical millimetres.
// No production rendering, credentials, database or HTML template mutation.
export type CardSize={width:number;height:number};
export type CardField='username'|'password'|'profile'|'price'|'validity'|'quota'|'duration'|'network'|'custom';
export type CardElement={id:string;field:CardField;x:number;y:number;width:number;height:number;fontPt:number;color:string;bold:boolean;align:'left'|'center'|'right';text:string};
export const CARD_FIELDS:ReadonlyArray<{key:CardField;label:string;sample:string}>=[
 {key:'username',label:'اسم المستخدم',sample:'USER1234'},
 {key:'password',label:'كلمة المرور',sample:'PASS5678'},
 {key:'profile',label:'اسم الباقة',sample:'باقة 5 GB'},
 {key:'price',label:'السعر',sample:'500'},
 {key:'validity',label:'الصلاحية',sample:'7 أيام'},
 {key:'quota',label:'الحجم',sample:'5 GB'},
 {key:'duration',label:'مدة الاستخدام',sample:'24 ساعة'},
 {key:'network',label:'اسم الشبكة',sample:'حضرموت راديوس'},
 {key:'custom',label:'نص مخصص',sample:'للدعم الفني'}
];
export const CARD_DEFAULT_SIZE:CardSize={width:60,height:35};
export const MAX_CARD_IMAGE_BYTES=5*1024*1024;
const clamp=(n:number,min:number,max:number,fallback:number)=>Math.round(Math.min(max,Math.max(min,Number.isFinite(n)?n:fallback))*100)/100;
export function normalizeCardSize(size:CardSize):CardSize{return {width:clamp(size.width,20,210,60),height:clamp(size.height,10,297,35)}}
export function constrainElement(e:CardElement,size:CardSize):CardElement{
 const s=normalizeCardSize(size);
 const width=clamp(e.width,2,s.width,20),height=clamp(e.height,2,s.height,6);
 return {...e,width,height,x:clamp(e.x,0,s.width-width,0),y:clamp(e.y,0,s.height-height,0),fontPt:clamp(e.fontPt,4,72,10),color:/^#[0-9a-fA-F]{6}$/.test(e.color)?e.color:'#000000'};
}
export function moveCardElement(e:CardElement,size:CardSize,dxPx:number,dyPx:number,previewWidth:number,previewHeight:number):CardElement{
 if(![dxPx,dyPx,previewWidth,previewHeight].every(Number.isFinite)||previewWidth<=0||previewHeight<=0)return constrainElement(e,size);
 return constrainElement({...e,x:e.x+dxPx*size.width/previewWidth,y:e.y+dyPx*size.height/previewHeight},size);
}
export function sampleCardElement(field:CardField,id:string,size:CardSize):CardElement{
 return constrainElement({id,field,x:3,y:3,width:Math.min(34,size.width),height:6,fontPt:10,color:'#000000',bold:true,align:'center',text:CARD_FIELDS.find(f=>f.key===field)?.sample||''},size);
}
export function acceptableCardImage(file:{type:string;size:number}):boolean{
 return ['image/png','image/jpeg','image/webp'].includes(file.type)&&Number.isSafeInteger(file.size)&&file.size>0&&file.size<=MAX_CARD_IMAGE_BYTES;
}
export function cardImageDimensionsAllowed(width:number,height:number):boolean{
 return Number.isSafeInteger(width)&&Number.isSafeInteger(height)&&width>0&&height>0&&width<=8192&&height<=8192&&width*height<=16000000;
}
