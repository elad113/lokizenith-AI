// Static COLLADA 1.4.1 package for EurekaWorld: mesh + relative PNGs.
const enc = new TextEncoder();
const esc = value => String(value ?? '').replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'})[c]);
const safe = name => String(name || 'model').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[-_]+|[-_]+$/g, '').slice(0, 64) || 'model';
function number(n) {
  if (!Number.isFinite(n)) throw new Error('The model contains invalid mesh coordinates.');
  return String(Math.round(n * 1e6) / 1e6);
}
function source(id, values, params) {
  return '<source id="'+id+'"><float_array id="'+id+'-a" count="'+values.length+'">'+values.map(number).join(' ')+'</float_array><technique_common><accessor source="#'+id+'-a" count="'+(values.length/params.length)+'" stride="'+params.length+'">'+params.map(p=>'<param name="'+p+'" type="float"/>').join('')+'</accessor></technique_common></source>';
}
function rgba(c, alpha = 1) {
  return [c?.r ?? 1,c?.g ?? 1,c?.b ?? 1,alpha].map(number).join(' ');
}
async function png(texture, tint) {
  const image = texture.image;
  if (!image?.width || !image?.height) throw new Error('A texture could not be decoded. Wait for the preview, then retry.');
  const canvas = document.createElement('canvas');
  const ratio = Math.min(1, 1024/Math.max(image.width,image.height));
  canvas.width = Math.max(1,Math.round(image.width*ratio)); canvas.height = Math.max(1,Math.round(image.height*ratio));
  const ctx = canvas.getContext('2d',{willReadFrequently:!!tint});
  const data = ArrayBuffer.isView(image.data) ? image.data : null;
  if (data) {
    if (!(data instanceof Uint8Array || data instanceof Uint8ClampedArray) || data.length !== image.width*image.height*4) throw new Error('This texture format is not supported by the COLLADA exporter.');
    const target = document.createElement('canvas');
    target.width = image.width; target.height = image.height;
    target.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data),image.width,image.height),0,0);
    ctx.drawImage(target,0,0,canvas.width,canvas.height);
  } else ctx.drawImage(image,0,0,canvas.width,canvas.height);
  if (tint && (tint.r < .999 || tint.g < .999 || tint.b < .999)) {
    const pixels = ctx.getImageData(0,0,canvas.width,canvas.height);
    const linear = x => x <= .04045 ? x/12.92 : ((x+.055)/1.055)**2.4;
    const srgb = x => x <= .0031308 ? 12.92*x : 1.055*x**(1/2.4)-.055;
    const factors = [tint.r,tint.g,tint.b];
    for(let i=0;i<pixels.data.length;i+=4)
      for(let j=0;j<3;j++) pixels.data[i+j]=255*srgb(linear(pixels.data[i+j]/255)*factors[j]);
    ctx.putImageData(pixels,0,0);
  }
  const blob = await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
  if (!blob) throw new Error('Could not encode a model texture.');
  return new Uint8Array(await blob.arrayBuffer());
}
const crcTable = Uint32Array.from({length:256},(_,n)=>{
  for(let k=0;k<8;k++) n=n&1 ? (n>>>1)^0xedb88320 : n>>>1;
  return n>>>0;
});
function crc32(bytes) {
  let n=0xffffffff;
  for(const b of bytes) n=(n>>>8)^crcTable[(n^b)&255];
  return (n^0xffffffff)>>>0;
}
function block(size,fields) {
  const bytes=new Uint8Array(size), d=new DataView(bytes.buffer);
  for(const [offset,value,wide] of fields) wide?d.setUint32(offset,value,true):d.setUint16(offset,value,true);
  return bytes;
}
export async function makeZip(files) {
  const parts=[], dir=[];
  let offset=0,dirSize=0;
  for(const file of files) {
    const name=enc.encode(file.name), raw=file.bytes;
    const crc=crc32(raw);
    let bytes=raw, method=0;
    if(file.name.endsWith('.dae') && typeof CompressionStream==='function') {
      try {
        const stream=new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'));
        const compressed=new Uint8Array(await new Response(stream).arrayBuffer());
        if(compressed.length<raw.length){bytes=compressed;method=8;}
      } catch { /* ZIP STORE is compatible with older browsers. */ }
    }
    const loc=block(30,[[0,0x04034b50,1],[4,20],[8,method],[12,33],[14,crc,1],[18,bytes.length,1],[22,raw.length,1],[26,name.length]]);
    const cd=block(46,[[0,0x02014b50,1],[4,20],[6,20],[10,method],[14,33],[16,crc,1],[20,bytes.length,1],[24,raw.length,1],[28,name.length],[42,offset,1]]);
    parts.push(loc,name,bytes); dir.push(cd,name);
    offset+=loc.length+name.length+bytes.length; dirSize+=cd.length+name.length;
  }
  return new Blob([...parts,...dir,block(22,[[0,0x06054b50,1],[8,files.length],[10,files.length],[12,dirSize,1],[16,offset,1]])],{type:'application/zip'});
}

export async function packCollada(THREE, root, title, opts={}) {
  const textures=[], imageKeys=new Map(), materials=[], materialKeys=new Map();
  const shapes=[], nodes=[];
  const textureBytes=opts.textureBytes || png;
  const sizeFloor=.001;
  let totalFaces=0, sizeWarnings=0, skipped=0;
  function material(mat, uv) {
    const map=mat?.map || mat?.userData?._savedMap;
    const texture=map && uv ? map : null;
    if (map && !uv) throw new Error('A material has a texture but the model is missing its UV coordinates.');
    const key=(mat?.uuid||'default')+(texture?'/uv':'');
    if(materialKeys.has(key)) return materialKeys.get(key);
    const id='material-'+materials.length;
    let img=null;
    if(texture) {
      const tint=mat.userData?._savedMapColor || mat.color;
      const key=(texture.source?.uuid||texture.uuid)+'/'+rgba(tint);
      if(!imageKeys.has(key)) {
        if(textures.length>=96) throw new Error('This model has too many texture images for a lightweight Eureka package.');
        const texId='texture-'+textures.length, name='textures/'+texId+'.png';
        imageKeys.set(key,{id:texId,name,texture,tint});textures.push(imageKeys.get(key));
      }
      img=imageKeys.get(key);
    }
    const emit=mat?.emissive?.clone()?.multiplyScalar(mat.emissiveIntensity ?? 1);
    const opacity=mat?.transparent ? mat.opacity ?? 1 : 1;
    materials.push({id,img,name:mat?.name||id, base:rgba(mat?.color),emit:rgba(emit||{r:0,g:0,b:0}),opacity,shininess:Math.round(100*(1-(mat?.roughness??.8)))});
    materialKeys.set(key,id);
    return id;
  }

  root.updateMatrixWorld(true);
  const inv=new THREE.Matrix4().copy(root.matrixWorld).invert();
  root.traverse(o=>{
    if(!o.isMesh||!o.geometry) return;
    if(o.isSkinnedMesh || o.morphTargetInfluences?.some(x=>x!==0)) throw new Error('DAE packaging supports static meshes. Use GLB for this animated or rigged model.');
    if(o.isInstancedMesh) throw new Error('Convert mesh instances to static meshes before exporting to DAE.');
    const g=o.geometry, pos=g.getAttribute('position'), normals=g.getAttribute('normal'), index=g.index;
    if(!pos?.count) return;
    const matrix=new THREE.Matrix4().multiplyMatrices(inv,o.matrixWorld), mirror=matrix.determinant()<0;
    const normalMatrix=new THREE.Matrix3().getNormalMatrix(matrix);
    const p=new THREE.Vector3(), n=new THREE.Vector3(), tex=new THREE.Vector2();
    const va=new THREE.Vector3(), vb=new THREE.Vector3(), vc=new THREE.Vector3();
    const count=index?.count??pos.count;
    const groups=Array.isArray(o.material)?g.groups:[{start:0,count,materialIndex:0}];
    if(!groups.length) throw new Error('A multi-material mesh is missing its face groups.');
    const geomId='geometry-'+shapes.length, allPos=[], allNormals=[], uvSources=[], triangles=[], bindings=new Map();
    const meshBounds=new THREE.Box3();
    for(const group of groups) {
      const mat=Array.isArray(o.material)?o.material[group.materialIndex]:o.material;
      const map=mat?.map || mat?.userData?._savedMap, uv=g.getAttribute(map?.channel ? 'uv'+map.channel : 'uv');
      const id=geomId+'-group-'+triangles.length, mid=material(mat,uv);
      const xs=[], ns=[], uvs=[], indices=[], remap=new Map();
      const bounds=new THREE.Box3();
      if(map?.matrixAutoUpdate) map.updateMatrix();
      const start=Math.max(0,group.start,g.drawRange.start), end=Math.min(count,group.start+group.count,g.drawRange.start+g.drawRange.count);
      for(let off=start;off+2<end;off+=3) {
        const face=[off,off+(mirror?2:1),off+(mirror?1:2)].map(i=>index?index.getX(i):i);
        if(new Set(face).size!==3){skipped++;continue;}
        if(face.some(i=>i>=pos.count||i<0)) throw new Error('A triangle points to a missing vertex.');
        const a=va.fromBufferAttribute(pos,face[0]).applyMatrix4(matrix);
        const b=vb.fromBufferAttribute(pos,face[1]).applyMatrix4(matrix);
        const c=vc.fromBufferAttribute(pos,face[2]).applyMatrix4(matrix);
        const cross=b.sub(a).cross(c.sub(a));
        if(cross.lengthSq()<=1e-24){skipped++;continue;}
        if(++totalFaces>180000) throw new Error('This model exceeds 180,000 triangles for DAE. Reduce detail or use GLB.');
        for(const vi of face) {
          if(!remap.has(vi)) {
            remap.set(vi,remap.size);
            p.fromBufferAttribute(pos,vi).applyMatrix4(matrix);
            bounds.expandByPoint(p); xs.push(p.x,p.y,p.z);
            if(normals) { n.fromBufferAttribute(normals,vi).applyMatrix3(normalMatrix).normalize(); ns.push(n.x,n.y,n.z); }
            if(uv) {
              tex.fromBufferAttribute(uv,vi);
              if(map) tex.applyMatrix3(map.matrix);
              uvs.push(tex.x,(map?.flipY===false)?1-tex.y:tex.y);
            }
          }
          const i=remap.get(vi);
          indices.push(i);if(normals)indices.push(i);if(uv)indices.push(i);
        }
      }
      if(!indices.length) continue;
      meshBounds.union(bounds);
      const stride=1+Number(!!normals)+Number(!!uv), base=allPos.length/3;
      for(let i=0;i<indices.length;i+=stride) {
        indices[i]+=base;
        if(normals) indices[i+1]+=base;
      }
      for(const x of xs) allPos.push(x);
      for(const n of ns) allNormals.push(n);
      if(uv) uvSources.push(source(id+'-t',uvs,['S','T']));
      triangles.push('<triangles material="'+mid+'" count="'+indices.length/(stride*3)+'"><input semantic="VERTEX" source="#'+geomId+'-v" offset="0"/>'+
        (normals?'<input semantic="NORMAL" source="#'+geomId+'-n" offset="1"/>':'')+(uv?'<input semantic="TEXCOORD" source="#'+id+'-t" offset="'+(normals?2:1)+'" set="0"/>':'')+'<p>'+indices.join(' ')+'</p></triangles>');
      bindings.set(mid,!!uv);
    }
    if(!triangles.length) return;
    const dims=meshBounds.getSize(new THREE.Vector3());
    if(Math.min(dims.x,dims.y,dims.z)<sizeFloor) sizeWarnings++;
    const name=esc(o.name||title||geomId);
    shapes.push('<geometry id="'+geomId+'" name="'+name+'"><mesh>'+source(geomId+'-p',allPos,['X','Y','Z'])+
      (normals?source(geomId+'-n',allNormals,['X','Y','Z']):'')+uvSources.join('')+
      '<vertices id="'+geomId+'-v"><input semantic="POSITION" source="#'+geomId+'-p"/></vertices>'+triangles.join('')+'</mesh></geometry>');
    nodes.push('<node id="node-'+geomId+'" name="'+name+'"><instance_geometry url="#'+geomId+'"><bind_material><technique_common>'+
      [...bindings].map(([mid,uv])=>'<instance_material symbol="'+mid+'" target="#'+mid+'">'+(uv?'<bind_vertex_input semantic="UVSET0" input_semantic="TEXCOORD" input_set="0"/>':'')+'</instance_material>').join('')+
      '</technique_common></bind_material></instance_geometry></node>');
  });
  if(!shapes.length) throw new Error('No valid triangles to export.');
  const stamp=new Date().toISOString();
  const images=textures.length?'<library_images>'+textures.map(t=>'<image id="'+t.id+'"><init_from>'+t.name+'</init_from></image>').join('')+'</library_images>':'';
  const effects=materials.map(m=>'<effect id="'+m.id+'-fx"><profile_COMMON>'+
    (m.img?'<newparam sid="surface0"><surface type="2D"><init_from>'+m.img.id+'</init_from></surface></newparam><newparam sid="sampler0"><sampler2D><source>surface0</source><wrap_s>WRAP</wrap_s><wrap_t>WRAP</wrap_t></sampler2D></newparam>':'')+
    '<technique sid="common"><phong><emission><color>'+m.emit+'</color></emission><diffuse>'+(m.img?'<texture texture="sampler0" texcoord="UVSET0"/>':'<color>'+m.base+'</color>')+'</diffuse><specular><color>0.15 0.15 0.15 1</color></specular><shininess><float>'+m.shininess+'</float></shininess>'+
    (m.opacity<1?'<transparent opaque="A_ONE"><color>1 1 1 1</color></transparent><transparency><float>'+number(m.opacity)+'</float></transparency>':'')+
    '</phong></technique></profile_COMMON></effect>').join('');
  const xml='<?xml version="1.0" encoding="utf-8"?>\n<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1"><asset><contributor><authoring_tool>Lokizenith 3D Studio</authoring_tool></contributor><created>'+stamp+'</created><modified>'+stamp+'</modified><unit name="meter" meter="1"/><up_axis>Y_UP</up_axis></asset>'+
    images+'<library_effects>'+effects+'</library_effects><library_materials>'+materials.map(m=>'<material id="'+m.id+'" name="'+esc(m.name)+'"><instance_effect url="#'+m.id+'-fx"/></material>').join('')+'</library_materials><library_geometries>'+shapes.join('\n')+'</library_geometries><library_visual_scenes><visual_scene id="Scene" name="'+esc(title)+'">'+nodes.join('\n')+'</visual_scene></library_visual_scenes><scene><instance_visual_scene url="#Scene"/></scene></COLLADA>';
  const slug=safe(title);
  const zipFiles=[{name:slug+'.dae',bytes:enc.encode(xml)}];
  for(const t of textures) {
    const bytes=await textureBytes(t.texture,t.tint);
    if(!(bytes instanceof Uint8Array) || !bytes.length) throw new Error('A PNG texture could not be packaged.');
    zipFiles.push({name:t.name,bytes});
  }
  zipFiles.push({name:'IMPORT.txt',bytes:enc.encode('Extract the ZIP first. Keep textures/ beside the DAE. Then import the DAE and enable Include textures if your importer supports it. If automatic texture upload is unavailable, apply the PNGs manually. Export contains base-color images and static geometry, not rigs or PBR maps.\n'+
    'Triangles: '+totalFaces+'\nTexture images: '+textures.length+'\nSubmeshes with an extent below 0.001 m: '+sizeWarnings+'\nDegenerate triangles skipped: '+skipped+'\n'+
    (sizeWarnings?'Some viewers may reject thin parts. Inspect those parts or use GLB if needed.\n':'')+
    'Generate the required levels of detail in your viewer before uploading.\n')});
  const blob=await makeZip(zipFiles);
  return {blob,name:slug+'-dae.zip',textureCount:textures.length,totalFaces,sizeWarnings,skipped};
}
