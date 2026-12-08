/** Request/reply bridge for packaged HTML only. No native objects are exposed. */
(() => {
 const pending=new Map(); let sequence=0;
 const session=crypto.randomUUID();
 window.lithReceiveTheme=theme=>{
  document.documentElement.style.colorScheme=theme.appearance;
  const style=document.documentElement.style,fonts=theme.fonts||{};
  for(const [key,value] of Object.entries(theme.colors))style.setProperty('--lith-'+key,value);
  for(const [key,value] of Object.entries(theme.metrics||{}))style.setProperty('--lith-'+key,key==='floatingToolChrome'?String(value):value+'px');
  style.setProperty('--lith-font-ui',(fonts.ui&&fonts.ui.family?JSON.stringify(fonts.ui.family)+',':'')+'-apple-system,BlinkMacSystemFont,sans-serif');
  style.setProperty('--lith-font-mono',(fonts.terminal&&fonts.terminal.family?JSON.stringify(fonts.terminal.family)+',':'')+'ui-monospace,SFMono-Regular,Menlo,monospace');
  style.fontSize=theme.fontSize+'px';
  window.dispatchEvent(new CustomEvent('lith-theme',{detail:theme}));
 };
 window.lithReceivePanelUpdate=message=>window.dispatchEvent(new CustomEvent('lith-panel-update',{detail:message.value}));
 window.lithReceiveReply=reply=>{
  const call=pending.get(reply.id);if(!call)return;
  pending.delete(reply.id);clearTimeout(call.timer);
  reply.ok?call.resolve(reply.value):call.reject(Error(reply.error||'Extension command failed'));
 };
 window.lithPanel=Object.freeze({
  command(command,argument=null){
   if(pending.size>=16)return Promise.reject(Error('Too many pending commands'));
   const id=session+':'+(++sequence),message={op:'command',id,command,argument};
   if(new TextEncoder().encode(JSON.stringify(message)).length>2097152)return Promise.reject(Error('Message exceeds 2 MiB'));
   return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{pending.delete(id);reject(Error('Extension did not respond in time'));},15000);
    pending.set(id,{resolve,reject,timer});
    try{window.webkit.messageHandlers.lith.postMessage(message);}catch(e){clearTimeout(timer);pending.delete(id);reject(e);}
   });
  }
 });
 addEventListener('pagehide',()=>{for(const call of pending.values()){clearTimeout(call.timer);call.reject(Error('Panel closed'));}pending.clear();});
})();
