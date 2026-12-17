// Orthographic clay miniatures. Each ellipsoid contributes the nearest
// surface per pixel. Render once per pose, then reuse the portrait on the table.
export function portrait(id, yaw = 0) {
  const canvas = document.createElement("canvas");
  const n = canvas.width = canvas.height = 300;
  const ctx = canvas.getContext("2d");
  const pixels = ctx.createImageData(n, n);
  const depth = new Float32Array(n*n).fill(-Infinity);
  const fur = ["", "#de5831", "#313d62", "#e5d7bd"][id];
  const trim = ["", "#a5233b", "#277977", "#57426d"][id];
  const ink = "#201e2c", cream = "#fff1d2", gold = "#ffc364";
  function oval(x,y,z,a,b,c,hex,tilt=0) {
    const u = 50+x*Math.cos(yaw)+z*Math.sin(yaw);
    const v = z*Math.cos(yaw)-x*Math.sin(yaw);
    const rgb = hex.slice(1).match(/../g).map(h=>parseInt(h,16));
    const radius = Math.max(a,b);
    const s = Math.sin(tilt), t = Math.cos(tilt);
    for(let j=Math.max(0,Math.floor((y-radius)*3)); j<Math.min(n,(y+radius)*3); j++){
      for(let i=Math.max(0,Math.floor((u-radius)*3)); i<Math.min(n,(u+radius)*3); i++){
        const dx=i/3-u, dy=j/3-y;
        const p=(dx*t+dy*s)/a, q=(dy*t-dx*s)/b;
        const r=1-p*p-q*q;
        if(r<=0) continue;
        const w=Math.sqrt(r), k=j*n+i;
        if(v+w*c<=depth[k]) continue;
        depth[k]=v+w*c;
        const nx=p*t-q*s, ny=p*s+q*t;
        const light=Math.max(0,-.46*nx-.7*ny+.54*w);
        const shine=65*Math.pow(Math.max(0,-.26*nx-.4*ny+.878*w),28);
        for(let h=0;h<3;h++) pixels.data[k*4+h]=rgb[h]*(.59+.49*light)+shine+(1-w)**3*38;
        pixels.data[k*4+3]=255;
      }
    }
  }
  oval(0,92,0,34,7,26,ink);
  oval(0,89,0,33,6,26,gold);
  oval(0,78,0,30,16,24,trim);
  for(const d of [-1,1]){
    oval(d*23,25,-4,12,id===3?13:21,9,fur,-d*.43);
    oval(d*24,23,3,7,id===3?8:14,5,id===3?ink:"#ffaf91",-d*.43);
    oval(d*10,78,16,5,17,6,gold,d*.95);
  }
  oval(0,46,0,36,31,29,fur);
  for(const d of [-1,1]){
    if(id===1) oval(d*16,56,19,17,10,9,cream,-d*.4);
    if(id===3) oval(d*14,47,24,11,10,6,ink,d*.4);
    oval(d*14,46,29,5,6,3,id===3?gold:ink);
    oval(d*14-1,44,32,1.6,1.6,1,cream);
    oval(d*14,37,29,7,1.8,2,id===1?ink:gold,-d*.28);
    oval(d*6,58,27,9,7,5,cream);
    oval(d*25,80,22,7,6,6,fur);
  }
  oval(0,54,33,4,3,3,ink);
  oval(0,29,26,3,6,2,gold);
  oval(0,83,27,5,5,4,gold);
  ctx.putImageData(pixels,0,0);
  const bytes=Uint8Array.from(atob(canvas.toDataURL().split(",")[1]), ch=>ch.charCodeAt(0));
  return URL.createObjectURL(new Blob([bytes],{type:"image/png"}));
}
