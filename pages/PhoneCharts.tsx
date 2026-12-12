import { Canvas, Text, View } from "nsh";
import type { overview } from "../overview";

type Summary = ReturnType<typeof overview>;
export const colors = ["#46634e","#d69c49","#88a99e","#b67e69","#9b97b5","#b4b876","#778797","#b6988e"];

export function Glyph(props: {name:string;active?:boolean}) {
  const name=props.name;
  const ink = props.active!==false ? "#1e402f" : "#171916";
  return <Canvas class="size-7" draw={(c,{width})=>{
    c.scale(width/28,width/28);
    c.strokeStyle=ink; c.fillStyle=ink; c.lineWidth=2; c.lineCap="round"; c.lineJoin="round";
    const line=(...p:number[])=>{c.beginPath();c.moveTo(p[0],p[1]);for(let i=2;i<p.length;i+=2)c.lineTo(p[i],p[i+1]);c.stroke()};
    const box=(x:number,y:number,w:number,h:number,r:number)=>{c.beginPath();c.roundRect(x,y,w,h,r);c.fill()};
    if(name==="book"){
      box(3,1,21,26,3); c.fillStyle="#f6f5ef";box(6,21,20,4,2);box(7,3,1.6,16,1);
    }else if(name==="概览"){
      line(3,3,3,24,25,24);line(4,17,11,10,17,14,24,7);
      for(const [x,y] of [[4,17],[11,10],[17,14],[24,7]]){c.beginPath();c.arc(x,y,2.3,0,7);c.fill()}
    }else if(name==="流水"){
      box(1,4,26,20,4);c.fillStyle="#f9faf7";
      for(let i=0;i<3;i++){box(5,8+i*5,2,2,1);box(9,8+i*5,14,2,1)}
    }else if(name==="plus"){line(5,14,23,14);line(14,5,14,23)}
    else if(name==="search"){c.beginPath();c.arc(11,11,8,0,7);c.stroke();line(17,17,24,24)}
    else{
      c.beginPath();c.moveTo(7,22);c.bezierCurveTo(-1,22,0,12,6,12);c.bezierCurveTo(6,2,21,1,22,12);c.bezierCurveTo(29,13,28,22,21,22);c.closePath();
      if(name==="cloud"){c.lineWidth=1.6;c.stroke()}else c.fill()
    }
  }}/>;
}

export function Trend(props:{summary:Summary}) {
  const s=props.summary;
  return <View class="gap-1">
    <Canvas class="h-36 w-full" draw={(c,{width:w,height:h})=>{
      const extent=Math.max(1,...s.trend.map(p=>Math.abs(p.y)));
      const unit=10**Math.floor(Math.log10(extent));
      const cap=([1,2,2.5,5,10].find(n=>n*unit>=extent)??10)*unit;
      const axis=cap>=1e6?(cap/1e6)+"M":cap.toLocaleString("en-US");
      c.fillStyle="#858784"; c.font="12px sans-serif";c.textAlign="right";c.textBaseline="middle";
      const left=Math.max(42,c.measureText("−"+axis).width+9), mid=h/2;
      const y=(value:number)=>mid-value/cap*(mid-9);
      for(const n of [1,0,-1]){
        const yy=y(n*cap);
        c.fillText(n===0?"0":n===1?axis:"−"+axis,left-6,yy);
        c.strokeStyle=n===0?"#bfc5bd":"#e2e5e0";c.lineWidth=1;
        c.beginPath(); c.moveTo(left,yy); c.lineTo(w,yy); c.stroke();
      }
      c.beginPath();c.moveTo(left,mid);
      let last=mid;
      for(const p of s.trend){
        const x=left+p.x*(w-left-1);c.lineTo(x,last);last=y(p.y);c.lineTo(x,last);
      }
      c.strokeStyle="#416449";c.lineWidth=2;c.stroke();c.lineTo(w,mid);c.closePath();
      const g=c.createLinearGradient(0,0,0,h);
      g.addColorStop(0,"#45694e63");g.addColorStop(.5,"#45694e08");g.addColorStop(1,"#45694e63");c.fillStyle=g;c.fill();
    }}/>
    <View class="flex-row justify-between">
      <Text class="text-xs text-[#858784]">{s.start}</Text>
      <Text class="text-xs text-[#858784]">{s.today}</Text>
    </View>
  </View>;
}

export function Ring(props:{summary:Summary}){
  const s=props.summary;
  return <Canvas class="size-24" draw={(c,{width})=>{
    const r=width/2;
    c.lineWidth=r*.28;
    let start=-Math.PI/2;
    s.categories.forEach((cat,i)=>{
      const end=start+Math.PI*2*cat.share;
      c.strokeStyle=colors[i%colors.length];
      c.beginPath();c.arc(r,r,r*.84,start,end);c.stroke();start=end;
    });
  }}/>;
}
