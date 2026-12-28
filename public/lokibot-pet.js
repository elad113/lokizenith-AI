import * as T from '/vendor/three/three.module.js';


let renderer, scene, root, camera, head, lids, frame, current, tool;


function mesh(parent,geometry,material,x,y,z){
  const o=new T.Mesh(geometry,material);
  o.position.set(x,y,z); parent.add(o); return o;
}
function gloss(parent,x,y,z,w,h,d,color,roughness=.48){
  const o=mesh(parent,new T.SphereGeometry(1,32,22),new T.MeshStandardMaterial({color,roughness}),x,y,z);
  o.scale.set(w,h,d);return o;
}
function stroke(parent,points,r,color){
  return mesh(parent,new T.TubeGeometry(new T.CatmullRomCurve3(points.map(p=>new T.Vector3(...p))),24,r,8,false),new T.MeshStandardMaterial({color}),0,0,0);
}
const atlas=await new T.TextureLoader().loadAsync('/lokibot-fur.png');
atlas.colorSpace=T.SRGBColorSpace;
const tones=['#ff6193','#ffbc33','#67bff7'];
// Build a rounded front surface from distances to the fur silhouette.
// The texture supplies strand detail. Eyes, smile, accessories and light are independent.
function pillow(kind,tone){
  const i=['heart','star','cloud'].indexOf(kind), n=128;
  const sample=document.createElement('canvas');sample.width=sample.height=n;
  const c=sample.getContext('2d');
  const size=atlas.image.width/3;
  c.drawImage(atlas.image,i*size,0,size,atlas.image.height,0,0,n,n);
  const rgba=c.getImageData(0,0,n,n).data;
  const dist=new Float32Array(n*n);
  for(let j=0;j<dist.length;j++)dist[j]=rgba[j*4+3]>110?100:0;
  for(let j=n+1;j<dist.length-n;j++)dist[j]=Math.min(dist[j],dist[j-n]+1,dist[j-1]+1,dist[j-n-1]+1.41,dist[j-n+1]+1.41);
  for(let j=dist.length-n-2;j>=0;j--)dist[j]=Math.min(dist[j],dist[j+n]+1,dist[j+1]+1,dist[j+n+1]+1.41,dist[j+n-1]+1.41);
  const geo=new T.PlaneGeometry(2.9,2.9,n-1,n-1);
  const {position,uv}=geo.attributes;
  for(let j=0;j<position.count;j++){
    position.setZ(j,.66*Math.sin(Math.min(1,Math.sqrt(dist[j]/40))*Math.PI/2));
    uv.setX(j,(i+.003+.994*uv.getX(j))/3);
  }
  geo.computeVertexNormals();
  const mat=new T.MeshBasicMaterial({map:atlas,transparent:true,alphaTest:.19});
  if(tone!==tones[i]){
    const tint=new T.Color(tone);
    mat.onBeforeCompile=s=>{
      s.uniforms.tint={value:tint};
      s.fragmentShader='uniform vec3 tint;\n'+s.fragmentShader.replace('#include <map_fragment>',`#include <map_fragment>
        float v=dot(diffuseColor.rgb,vec3(.32,.46,.22));
        diffuseColor.rgb=mix(tint*v*1.8,vec3(v),smoothstep(.48,.98,v));`);
    };
  }
  mesh(head,geo,mat,0,0,0);
}
let laptop,pencil;
function rig(bot){
  if(root){scene.remove(root);root.traverse(m=>{m.geometry?.dispose();m.material?.dispose();});}
  root=new T.Group();scene.add(root);
  head=new T.Group();root.add(head);
  const dark='#190f25';
  const fluffy=['heart','star','cloud','moon','drop','bloom','horn'];
  const kind=fluffy.includes(bot.kind)?bot.kind:({orb:'moon',sprout:'drop',comet:'bloom',cube:'horn'}[bot.kind]||'heart');
  if(['heart','star','cloud'].includes(kind))pillow(kind,bot.color);
  else{
    // Realistic fluffy mascot image on a gently floating plane; face is in the artwork.
    new T.TextureLoader().load('/lokibot-'+kind+'.webp',tex=>{
      tex.colorSpace=T.SRGBColorSpace;
      const m=mesh(head,new T.PlaneGeometry(3,3),new T.MeshBasicMaterial({map:tex,transparent:true,alphaTest:.05}),0,0,0);
      m.name='fluffy-mascot';
    });
  }
  lids=[];
  const drawnFace=['heart','star','cloud'].includes(kind);
  for(const s of drawnFace?[-1,1]:[]){
    const eye=new T.Group();head.add(eye);eye.position.set(s*.39,.041,.671);lids.push(eye);
    gloss(eye,0,0,0,.167,.206,.108,'#301325',.23);
    gloss(eye,0,.013,.037,.156,.18,.097,'#0a0816',.08);
    gloss(eye,-.054,.088,.128,.05,.05,.017,'white');
    gloss(eye,.065,-.068,.129,.021,.022,.011,'#fff4ed');
    stroke(head,[[s*.3,.326,.673],[s*.393,.367,.676],[s*.48,.341,.661]],.022,dark);
    for(let k=0;k<3;k++)gloss(head,s*(.55+k*.055),-.204+Math.sin(k*2)*.033,.666,.016,.017,.012,'#ffdfd0');
  }
  if(drawnFace){stroke(head,[[-.145,-.133,.69],[0,-.226,.706],[.145,-.133,.69]],.027,dark);
  for(const x of [-.145,.145])gloss(head,x,-.133,.69,.027,.027,.027,dark);}
  laptop=new T.Group();root.add(laptop);laptop.position.set(0,-.75,1);
  mesh(laptop,new T.BoxGeometry(1.28,.73,.06),new T.MeshStandardMaterial({color:'#46465d'}),0,0,0);
  gloss(laptop,0,0,.035,.082,.082,.02,'#eaeaff');
  pencil=new T.Group();root.add(pencil);pencil.rotation.z=-.54;
  mesh(pencil,new T.CylinderGeometry(.064,.064,.81,12),new T.MeshStandardMaterial({color:'#ffc447'}),0,0,0);
  mesh(pencil,new T.ConeGeometry(.064,.16,12),new T.MeshStandardMaterial({color:'#ffddad'}),0,-.48,0).rotation.x=Math.PI;
  const hat=new T.Group();head.add(hat);hat.position.set(kind==='heart'?-.39:.08,kind==='star'?1.03:.86,.54);hat.rotation.z=.2;
  if(bot.hat==='cap'){
    gloss(hat,0,.059,0,.682,.38,.635,'#27325e');
    gloss(hat,.103,.002,.51,.696,.055,.465,'#384981');
    gloss(hat,.06,.175,.586,.091,.084,.033,'#ffcb65');
  }else if(bot.hat==='beanie'){
    gloss(hat,0,.079,0,.72,.465,.66,'#ee865f');
    gloss(hat,0,.005,0,.77,.161,.717,'#e96448');
    gloss(hat,0,.562,0,.154,.154,.154,'#fffadd');
  }else if(bot.hat==='crown'){
    const gold=new T.MeshStandardMaterial({color:'#ffb731',metalness:.38,roughness:.32});
    mesh(hat,new T.CylinderGeometry(.372,.33,.232,32),gold,0,.231,0);
    for(let i=0;i<6;i++){
      const x=Math.sin(i*Math.PI/3)*.296,z=Math.cos(i*Math.PI/3)*.296;
      mesh(hat,new T.ConeGeometry(.144,.325,5),gold,x,.435,z);
      gloss(hat,x,.596,z,.048,.048,.048,'#ffe99e');
    }
    gloss(hat,0,.301,.375,.08,.096,.031,'#27d6b1');
  }
  tool=new T.Group();root.add(tool);
  mesh(tool,new T.TorusGeometry(.24,.033,10,42),new T.MeshStandardMaterial({color:'#ffca62'}),0,0,0);
  stroke(tool,[[.17,-.17,0],[.31,-.31,0],[.44,-.44,0]],.049,dark);
  tool.position.set(.61,.06,1);
}
function init(){
  renderer=new T.WebGLRenderer({antialias:true,alpha:true,preserveDrawingBuffer:true});
  renderer.setSize(480,480);
  scene=new T.Scene();camera=new T.OrthographicCamera(-1.7,1.7,1.7,-1.7,.1,20); camera.position.z=6;
  scene.add(new T.HemisphereLight(0xfff5ee,0xa2a1fe,1.35));
  for(const [x,y,z,color,power] of [[-4,4,3,0xffecc5,2.1],[4,2,-2,0x8befff,4],[1,-2,2,0xffc9d6,.48]]){
    const l=new T.DirectionalLight(color,power);l.position.set(x,y,z);scene.add(l);
  }
}
export function stopPet(){cancelAnimationFrame(frame);}
export function pet(canvas,bot,action='idle'){
  stopPet();
  const k=[bot.kind,bot.hat,bot.color].join('/');
  const ctx=canvas.getContext('2d');
  try{
    if(!renderer)init();
    if(k!==current){rig(bot);current=k;}
  }catch{
    const fallback=new Image();
    fallback.onload=()=>ctx.drawImage(fallback,0,0,canvas.width,canvas.height);
    fallback.src='/lokibot-'+({orb:'moon',sprout:'drop',comet:'bloom',cube:'horn'}[bot.kind]||bot.kind||'heart')+'.webp';return;
  }
  const still=matchMedia('(prefers-reduced-motion: reduce)').matches;
  let last=-100;
  function draw(ms){
    if(!canvas.isConnected) return;
    if(!still) frame=requestAnimationFrame(draw);
    if(ms-last<48)return;
    last=ms;
    const t=still?0:ms*.001, search=action==='searching', coding=action==='coding',writing=action==='writing';
    const blink=Math.min(1,.09+Math.abs((t+1)%4.2-2.1)*10);
    for(const eye of lids) eye.scale.y=blink;
    head.rotation.y=Math.sin(t*(search?3:.98))*(search?.31:.099);
    head.rotation.z=.075*Math.sin(t*1.55)+.04;
    head.rotation.x=(coding?.17:0)+Math.cos(t*2)*.043;
    root.position.y=.07*Math.sin(t*2.35);root.scale.setScalar(1+.02*Math.sin(t*3.1));
    tool.visible=search;tool.position.x=.51+.22*Math.sin(t*3);
    laptop.visible=coding;laptop.rotation.x=.12*Math.sin(t*12);
    pencil.visible=writing||action==='reviewing the group';
    pencil.position.set(.72+.22*Math.sin(t*5),-.44+.07*Math.sin(t*21),1.2);
    renderer.render(scene,camera);
    ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(renderer.domElement,0,0,canvas.width,canvas.height);
  }
  draw(0);
}
