'use client';

import { useEffect, useRef, useState, type PointerEvent, type ChangeEvent } from 'react';
import { CARD_FIELDS, CARD_DEFAULT_SIZE, normalizeCardSize, constrainElement, moveCardElement, sampleCardElement, acceptableCardImage, cardImageDimensionsAllowed, type CardElement, type CardField, type CardSize } from '@/lib/voucher-visual-layout';

import { parseCardDesign, decodeDesignImage, MAX_DESIGN_BYTES, type CardDesign } from '@/lib/voucher-design-file';

const input='w-full rounded-lg border border-border bg-background px-2 py-1.5 text-sm text-foreground';
const button='rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50';

export default function VoucherVisualEditor({onValidateDesign}: {onValidateDesign?: (design:CardDesign)=>Promise<void>} = {}){
 const [open,setOpen]=useState(false);
 const [previewMode,setPreviewMode]=useState<'username-only'|'same'|'different'>('different');
 const [size,setSize]=useState<CardSize>(CARD_DEFAULT_SIZE);
 const [items,setItems]=useState<CardElement[]>(()=>[
   sampleCardElement('username','username-1',CARD_DEFAULT_SIZE),
   constrainElement({...sampleCardElement('password','password-2',CARD_DEFAULT_SIZE),y:13},CARD_DEFAULT_SIZE)
 ]);
 const [selected,setSelected]=useState<string|null>('username-1');
 const [field,setField]=useState<CardField>('username');
 const [image,setImage]=useState<string|null>(null);
 const [fit,setFit]=useState<'contain'|'cover'|'fill'>('contain');
 const [error,setError]=useState('');
 const [name,setName]=useState('قالب جديد');
 const [fileBusy,setFileBusy]=useState(false);
 const [fileNotice,setFileNotice]=useState('');
 const imageBlob=useRef<Blob|null>(null);
 const fileLock=useRef(false);
 const imageRef=useRef<string|null>(null);
 const imageGeneration=useRef(0);
 const serial=useRef(2);
 const canvas=useRef<HTMLDivElement>(null);
 const drag=useRef<{id:string;pointer:number;startX:number;startY:number;element:CardElement;width:number;height:number;size:CardSize}|null>(null);
 const [scale,setScale]=useState(1);
 const visibleItems=items.filter(e=>previewMode!=='username-only'||e.field!=='password');
 const active=visibleItems.find(e=>e.id===selected);
 useEffect(()=>{if(window.location.hash==='#voucher-visual-editor')setOpen(true);},[]);
 useEffect(()=>()=>{imageGeneration.current++;if(imageRef.current)URL.revokeObjectURL(imageRef.current);},[]);
 useEffect(()=>{
   if(!open||!canvas.current)return;
   const node=canvas.current;
   const observer=new ResizeObserver(()=>setScale(node.clientWidth/size.width));
   observer.observe(node);setScale(node.clientWidth/size.width);
   return ()=>observer.disconnect();
 },[open,size.width]);
 function resize(next:CardSize){
   drag.current=null;
   const normalized=normalizeCardSize(next);
   setSize(normalized);setItems(old=>old.map(e=>constrainElement(e,normalized)));
 }
 function patch(id:string,change:Partial<CardElement>){
   setItems(old=>old.map(e=>e.id===id?constrainElement({...e,...change},size):e));
 }
 function add(){
   if(items.length>=32||(previewMode==='username-only'&&field==='password'))return;
   let id:string;do{id=`field-${++serial.current}`;}while(items.some(item=>item.id===id));
   const next=sampleCardElement(field,id,size);
   setItems(old=>[...old,next]);setSelected(next.id);
 }
 async function chooseImage(event:ChangeEvent<HTMLInputElement>){
   const file=event.target.files?.[0];event.target.value='';
   if(!file||fileLock.current)return;
   const generation=++imageGeneration.current;setError('');
   if(!acceptableCardImage(file)){setError('اختر صورة PNG أو JPG أو WebP لا يتجاوز حجمها 5 MB.');return;}
   const candidate=URL.createObjectURL(file);
   try{
     const probe=new Image();probe.src=candidate;await probe.decode();
     if(generation!==imageGeneration.current){URL.revokeObjectURL(candidate);return;}
     if(!cardImageDimensionsAllowed(probe.naturalWidth,probe.naturalHeight))throw new Error('dimensions');
     if(imageRef.current)URL.revokeObjectURL(imageRef.current);
     imageRef.current=candidate;imageBlob.current=file;setImage(candidate);
   }catch{
     URL.revokeObjectURL(candidate);
     if(generation===imageGeneration.current)setError('تعذر قراءة الصورة أو أن أبعادها كبيرة جدًا.');
   }
 }
 function removeImage(){if(fileLock.current)return;imageBlob.current=null;imageGeneration.current++;if(imageRef.current)URL.revokeObjectURL(imageRef.current);imageRef.current=null;setImage(null);setError('');}
 async function snapshotDesign():Promise<CardDesign>{
     const blob=imageBlob.current;
     const snapshot={version:1,name,size,mode:previewMode,fit,items};
     let background:CardDesign['background']=null;
     if(blob){
       const encoded=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>typeof reader.result==='string'?resolve(reader.result):reject(new Error('image'));reader.onerror=()=>reject(new Error('image'));reader.readAsDataURL(blob);});
       background={type:blob.type as NonNullable<CardDesign['background']>['type'],base64:encoded.slice(encoded.indexOf(',')+1)};
     }
     return parseCardDesign({...snapshot,background});
 }
 async function checkDesign(){
   if(fileLock.current||!onValidateDesign)return;
   fileLock.current=true;setFileBusy(true);setError('');setFileNotice('');
   try{
     const design=await snapshotDesign();
     if(new Blob([JSON.stringify(design)]).size>MAX_DESIGN_BYTES)throw new Error('size');
     await onValidateDesign(design);
     setFileNotice('اجتازت النسخة المرسلة فحص الخادم. لم يتم حفظ القالب على الخادم.');
   }catch{setError('لم يؤكد الخادم صلاحية التصميم. تحقق من الصورة والاتصال والصلاحيات.');}
   finally{fileLock.current=false;setFileBusy(false);}
 }
 async function exportDesign(){
   if(fileLock.current)return;
   fileLock.current=true;setFileBusy(true);setError('');setFileNotice('');
   try{
     const design=await snapshotDesign();
     const result=new Blob([JSON.stringify(design)],{type:'application/json'});
     if(result.size>MAX_DESIGN_BYTES)throw new Error('size');
     const url=URL.createObjectURL(result);
     try{const a=document.createElement('a');a.href=url;a.download='hadramout-card-design.json';a.click();}
     finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}
     setFileNotice('تم تجهيز ملف التصميم للتنزيل.');
   }catch{setError('تعذر تصدير التصميم. تحقق من الاسم والصورة والأبعاد.');}
   finally{fileLock.current=false;setFileBusy(false);}
 }
 async function importDesign(event:ChangeEvent<HTMLInputElement>){
   const file=event.target.files?.[0];event.target.value='';
   if(!file||fileLock.current)return;
   if(file.size===0||file.size>MAX_DESIGN_BYTES){setError('ملف التصميم فارغ أو أكبر من 8 MB.');return;}
   fileLock.current=true;setFileBusy(true);setError('');setFileNotice('');
   const generation=++imageGeneration.current;
   let url:string|null=null;
   try{
     const design=parseCardDesign(JSON.parse(await file.text()));
     let blob:Blob|null=null;
     if(design.background){
       const decoded=decodeDesignImage(design.background);
       const buffer=new ArrayBuffer(decoded.bytes.byteLength);
       new Uint8Array(buffer).set(decoded.bytes);
       blob=new Blob([buffer],{type:decoded.type});
       url=URL.createObjectURL(blob);
       const probe=new Image();probe.src=url;await probe.decode();
       if(!cardImageDimensionsAllowed(probe.naturalWidth,probe.naturalHeight))throw new Error('dimensions');
     }
     if(generation!==imageGeneration.current)return;
     drag.current=null;
     if(imageRef.current)URL.revokeObjectURL(imageRef.current);
     imageRef.current=url;imageBlob.current=blob;setImage(url);url=null;
     setName(design.name);setSize(design.size);setPreviewMode(design.mode);setFit(design.fit);setItems(design.items);
     setSelected(null);setField('username');
     setFileNotice('تم استرجاع التصميم والصورة في المعاينة المحلية.');
   }catch{if(generation===imageGeneration.current)setError('ملف التصميم غير صالح أو الصورة غير قابلة للقراءة. لم يتم استبدال المعاينة.');}
   finally{if(url)URL.revokeObjectURL(url);fileLock.current=false;setFileBusy(false);}
 }
 function begin(e:PointerEvent<HTMLButtonElement>,item:CardElement){
   if(e.button!==0||!canvas.current)return;
   const bounds=canvas.current.getBoundingClientRect();
   if(!bounds.width||!bounds.height)return;
   setSelected(item.id);e.currentTarget.setPointerCapture(e.pointerId);
   drag.current={id:item.id,pointer:e.pointerId,startX:e.clientX,startY:e.clientY,element:item,width:bounds.width,height:bounds.height,size:{...size}};
 }
 function move(e:PointerEvent<HTMLButtonElement>){
   const d=drag.current;if(!d||d.pointer!==e.pointerId)return;
   const next=moveCardElement(d.element,d.size,e.clientX-d.startX,e.clientY-d.startY,d.width,d.height);
   patch(d.id,{x:next.x,y:next.y});
 }
 function stop(e:PointerEvent<HTMLButtonElement>){if(drag.current?.pointer===e.pointerId)drag.current=null;}
 return <section id="voucher-visual-editor" dir="rtl" className="ao-card p-4 space-y-3">
   <div className="flex flex-wrap items-center justify-between gap-2">
     <div><h2 className="font-bold text-foreground">تصميم قالب الكرت</h2><p className="text-sm text-muted-foreground">معاينة محلية — يمكن حفظ ملف التصميم واسترجاعه، ولا تحفظ القوالب على الخادم أو تربطها بالباقات بعد.</p></div>
     <button type="button" className={button} aria-expanded={open} onClick={()=>{drag.current=null;setOpen(v=>!v);}}>{open?'إغلاق المحرر':'فتح المحرر المرئي'}</button>
   </div>
   {open&&<div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_280px]">
     <div className="space-y-3 min-w-0">
       <label className="block text-sm">اسم التصميم<input className={input} maxLength={80} value={name} onChange={e=>setName(e.target.value)}/></label>
       <div className="flex flex-wrap items-center gap-2"><button type="button" className={button} disabled={fileBusy} onClick={()=>void exportDesign()}>حفظ ملف التصميم</button>{onValidateDesign&&<button type="button" className={button} disabled={fileBusy} onClick={()=>void checkDesign()}>فحص التصميم على الخادم</button>}<label className="block text-sm">استرجاع تصميم (يستبدل المعاينة)<input type="file" accept=".json,application/json" className={input} disabled={fileBusy} onChange={importDesign}/></label></div>
       {fileNotice&&<p role="status" className="text-sm text-muted-foreground">{fileNotice}</p>}
       <div className="grid gap-2 sm:grid-cols-2">
         <label className="text-sm sm:col-span-2">نمط معاينة الكرت<select aria-label="نمط معاينة الكرت" className={input} value={previewMode} onChange={e=>{drag.current=null;setPreviewMode(e.target.value as typeof previewMode);setSelected(null);setField('username');}}><option value="username-only">اسم المستخدم فقط</option><option value="same">اسم المستخدم وكلمة المرور متشابهان</option><option value="different">اسم المستخدم وكلمة المرور مختلفان</option></select></label>
         <label className="text-sm">عرض الكرت (mm)<input className={input} type="number" min={20} max={210} step={0.5} value={size.width} onChange={e=>resize({...size,width:e.target.valueAsNumber})}/></label>
         <label className="text-sm">ارتفاع الكرت (mm)<input className={input} type="number" min={10} max={297} step={0.5} value={size.height} onChange={e=>resize({...size,height:e.target.valueAsNumber})}/></label>
         <label className="text-sm">صورة خلفية الكرت<input className={input} type="file" accept="image/png,image/jpeg,image/webp" disabled={fileBusy} onChange={chooseImage}/></label>
         <label className="text-sm">ملاءمة الصورة<select aria-label="ملاءمة الصورة" className={input} value={fit} onChange={e=>setFit(e.target.value as typeof fit)}><option value="contain">احتواء</option><option value="cover">تعبئة</option><option value="fill">تمديد</option></select></label>
       </div>
       {image&&<button type="button" className={button} disabled={fileBusy} onClick={removeImage}>إزالة الصورة من المعاينة</button>}
       {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
       <p className="text-xs text-muted-foreground">اسحب العنصر أو استخدم الأسهم لتحريكه. المعاينة على الشاشة مكبرة ولا تمثل قياس الطابعة الفعلي.</p>
       <div className="overflow-auto rounded-lg border border-border bg-muted p-3">
         <div ref={canvas} dir="ltr" className="relative mx-auto overflow-hidden bg-white text-black" style={{width:'100%',maxWidth:Math.min(700,size.width*8),aspectRatio:`${size.width}/${size.height}`}}>
           {/* eslint-disable-next-line @next/next/no-img-element -- decoded local blob preview, not remote */}
           {image&&<img src={image} alt="خلفية الكرت" className="pointer-events-none absolute inset-0 h-full w-full" style={{objectFit:fit}}/>}
           {visibleItems.map(item=><button key={item.id} type="button" aria-label={CARD_FIELDS.find(f=>f.key===item.field)?.label} aria-pressed={selected===item.id} onFocus={()=>setSelected(item.id)} onClick={()=>setSelected(item.id)} onPointerDown={e=>begin(e,item)} onPointerMove={move} onPointerUp={stop} onPointerCancel={stop} onLostPointerCapture={stop} onKeyDown={e=>{
             const delta:Record<string,[number,number]>={ArrowLeft:[-0.5,0],ArrowRight:[0.5,0],ArrowUp:[0,-0.5],ArrowDown:[0,0.5]};
             const step=delta[e.key];if(step){e.preventDefault();patch(item.id,{x:item.x+step[0],y:item.y+step[1]});}
           }} className={`absolute overflow-hidden cursor-move touch-none border border-dashed ${selected===item.id?'border-red-700 bg-white/20':'border-transparent'}`} style={{left:`${item.x/size.width*100}%`,top:`${item.y/size.height*100}%`,width:`${item.width/size.width*100}%`,height:`${item.height/size.height*100}%`,fontSize:item.fontPt*25.4/72*scale,fontWeight:item.bold?700:400,textAlign:item.align,color:item.color,lineHeight:1.1}}>
             <span dir={item.field==='username'||item.field==='password'?'ltr':'auto'} className="block break-all">{item.field==='password'&&previewMode==='same'?'USER1234':item.text}</span>
           </button>)}
         </div>
       </div>
     </div>
     <div className="space-y-3">
       <label className="block text-sm">إضافة عنصر<select aria-label="إضافة عنصر" className={input} value={field} onChange={e=>setField(e.target.value as CardField)}>{CARD_FIELDS.filter(f=>previewMode!=='username-only'||f.key!=='password').map(f=><option key={f.key} value={f.key}>{f.label}</option>)}</select></label>
       <button type="button" className={button} onClick={add} disabled={items.length>=32}>إضافة إلى الكرت</button>
       <label className="block text-sm">العنصر المحدد<select aria-label="العنصر المحدد" className={input} value={selected||''} onChange={e=>setSelected(e.target.value||null)}><option value="">اختر عنصرًا</option>{visibleItems.map((e,i)=><option key={e.id} value={e.id}>{CARD_FIELDS.find(f=>f.key===e.field)?.label} {i+1}</option>)}</select></label>
       {active&&<div className="space-y-2">
         <div className="grid grid-cols-2 gap-2" dir="ltr">
           {([{key:'x',label:'X (mm)',min:0,max:size.width},{key:'y',label:'Y (mm)',min:0,max:size.height},{key:'width',label:'العرض (mm)',min:2,max:size.width},{key:'height',label:'الارتفاع (mm)',min:2,max:size.height},{key:'fontPt',label:'الخط (pt)',min:4,max:72}] as const).map(p=><label key={p.key} className="text-xs">{p.label}<input type="number" className={input} min={p.min} max={p.max} step={0.1} value={active[p.key]} onChange={e=>patch(active.id,{[p.key]:e.target.valueAsNumber})}/></label>)}
           <label className="text-xs">لون الخط<input className={input} type="color" value={active.color} onChange={e=>patch(active.id,{color:e.target.value})}/></label>
         </div>
         <label className="block text-sm">المحاذاة<select className={input} value={active.align} onChange={e=>patch(active.id,{align:e.target.value as CardElement['align']})}><option value="left">يسار</option><option value="center">وسط</option><option value="right">يمين</option></select></label>
         <label className="flex gap-2 items-center text-sm"><input type="checkbox" checked={active.bold} onChange={e=>patch(active.id,{bold:e.target.checked})}/>خط عريض</label>
         {active.field==='custom'&&<label className="block text-sm">النص المخصص<input className={input} maxLength={120} value={active.text} onChange={e=>patch(active.id,{text:e.target.value})}/></label>}
         <button type="button" className={button} onClick={()=>{drag.current=null;setItems(old=>old.filter(e=>e.id!==active.id));setSelected(null);}}>إزالة العنصر من المعاينة</button>
       </div>}
     </div>
   </div>}
 </section>;
}
