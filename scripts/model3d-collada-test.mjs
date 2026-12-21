import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import * as THREE from '../public/vendor/three/three.module.js';
import { packCollada } from '../public/model3d-collada.mjs';

const root = new THREE.Group();
const texture = new THREE.Texture();
texture.repeat.set(2,3);
const shared = [
  new THREE.MeshStandardMaterial({name:'Wood',map:texture}),
  new THREE.MeshStandardMaterial({name:'Stone',map:texture}),
  ...Array.from({length:4},()=>new THREE.MeshStandardMaterial())
];
shared[0].userData._savedMap = texture;
shared[0].userData._savedMapColor = shared[0].color.clone();
shared[0].map = null; // preview texture visibility must never change exported texture files
const door = new THREE.Mesh(new THREE.BoxGeometry(1,2,.12), shared);
door.name = 'Door & jamb';
door.position.set(3, 1, 0);
door.scale.x = -1;
root.add(door,new THREE.Mesh(new THREE.PlaneGeometry(1,1),shared[2]));
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lZ0AAAAASUVORK5CYII=', 'base64');
const out = await packCollada(THREE,root,'Test Door',{textureBytes:async()=>png});
assert.equal(out.textureCount,1);
assert.equal(out.totalFaces,14);
assert.equal(out.sizeWarnings,1,'a multi-material box is not six thin parts');
const buf=Buffer.from(await out.blob.arrayBuffer()), files=new Map();
let i=0;
while (buf.readUInt32LE(i)===0x04034b50) {
  const n=buf.readUInt16LE(i+26), extra=buf.readUInt16LE(i+28), bytes=buf.readUInt32LE(i+18), method=buf.readUInt16LE(i+8);
  const name=buf.toString('utf8',i+30,i+30+n), start=i+30+n+extra;
  const data=buf.subarray(start,start+bytes);
  files.set(name, method===8?inflateRawSync(data):data);
  i=start+bytes;
}
assert.equal(buf.readUInt32LE(i),0x02014b50);
assert.equal(buf.readUInt32LE(buf.length-22),0x06054b50);
assert.deepEqual([...files.keys()],['test-door.dae','textures/texture-0.png','IMPORT.txt']);
assert.deepEqual(files.get('textures/texture-0.png'),png);
const xml=files.get('test-door.dae').toString();
assert.match(xml, /name="Door &amp; jamb"/);
assert.match(xml, /<init_from>textures\/texture-0\.png<\/init_from>/);
assert.match(xml, /<bind_vertex_input semantic="UVSET0"/);
assert.equal([...xml.matchAll(/<geometry id=/g)].length,2);
assert.equal([...xml.matchAll(/<instance_material symbol=/g)].length,7);
const ids=[...xml.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]), known=new Set(ids);
assert.equal(known.size,ids.length);
for (const m of xml.matchAll(/(?:url|source|target)="#([^"]+)"/g)) assert(known.has(m[1]),m[1]);
assert.match(files.get('IMPORT.txt').toString(), /extent below 0.001 m: 1/);
await assert.rejects(packCollada(THREE,new THREE.Group(),'empty'), /No valid triangles/);
const animated = new THREE.Group();
animated.add(new THREE.SkinnedMesh(new THREE.BoxGeometry(),new THREE.MeshStandardMaterial()));
await assert.rejects(packCollada(THREE,animated,'animated'), /static meshes/);
console.log('COLLADA package: textures, groups, thin-part report, references, archive, and invalid inputs passed.');
