onmessage=({data:{sources,input}})=>{
 try{
  const make=Function('return ('+input+')')();
  const rows=sources.map(source=>{
   const run=Function('items',source),data=make(),result=JSON.stringify(run(data));
   for(let i=0;i<8;i++)run(data);
   const samples=[];
   for(let j=0;j<9;j++){let n=0,t=performance.now();do{run(data);n++}while(performance.now()-t<12);samples.push((performance.now()-t)*1000/n)}
   return {result,us:samples.sort((a,b)=>a-b)[4]};
  });postMessage({rows});
 }catch(e){postMessage({error:String(e)})}
};
