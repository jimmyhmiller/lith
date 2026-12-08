export type Scene='route'|'query'|'bench';
type Part={key:string;title:string;x:number;y:number;width:number;height:number;language?:'js'|'json'|'html';role:string};
import layout from './layout.json';
export const parts=layout as Record<Scene,Part[]>;
export const defaults:Record<Scene,Record<string,string>>={
  route:{path:'/collection',model:'[\n  {"name":"Basalt","family":"Igneous"},\n  {"name":"Marble","family":"Metamorphic"}\n]',
    '/collection.controller':'return { title: "Field collection",\n  items: records.map(r => r.name).join(" · ") };',
    '/families.controller':'return { title: "Families",\n  items: [...new Set(records.map(r => r.family))].join(" · ") };',
    '/collection.page':'<h1>{{title}}</h1>\n<p>{{items}}</p>','/families.page':'<h1>{{title}}</h1>\n<p>{{items}}</p>',
    layout:'<style>body { padding: 16px; font: 16px Georgia } h1 { font-size: 24px }</style>\n<main>{{content}}</main>'},
  query:{expression:'specimens\n  .select("name", "quantity")\n  .where("family", "Igneous")\n  .orderBy("name")',dataset:'[\n  ["Granite","Igneous",5],\n  ["Marble","Metamorphic",3],\n  ["Basalt","Igneous",8]\n]'},
  bench:{baseline:'return items.filter(x => x > 8).length',candidate:'let hits = 0;\nfor (const x of items) if (x > 8) hits++;\nreturn hits',fixture:'Array.from({length:n}, (_, i) => i % 17)'}
};
