import { CHART_TOKENS } from "../ui";
import { Canvas, Text, token, View } from "nsh";
import type { overview } from "../overview";

type Summary = ReturnType<typeof overview>;
export const colors = () => CHART_TOKENS.map(t => token(t));

export function Trend(props:{summary:Summary}) {
  const s=props.summary;
  return <View class="gap-1">
    <Canvas class="h-36 w-full" draw={(c,{width:w,height:h})=>{
      const extent=Math.max(1,...s.trend.map(p=>Math.abs(p.y)));
      const unit=10**Math.floor(Math.log10(extent));
      const cap=([1,2,2.5,5,10].find(n=>n*unit>=extent)??10)*unit;
      const axis=cap>=1e6?(cap/1e6)+"M":cap.toLocaleString("en-US");
      c.fillStyle=token("muted-foreground"); c.font="12px sans-serif";c.textAlign="right";c.textBaseline="middle";
      const left=Math.max(42,c.measureText("−"+axis).width+9), mid=h/2;
      const y=(value:number)=>mid-value/cap*(mid-9);
      for(const n of [1,0,-1]){
        const yy=y(n*cap);
        c.fillText(n===0?"0":n===1?axis:"−"+axis,left-6,yy);
        c.strokeStyle=n===0?token("muted-foreground"):token("border");c.lineWidth=1;
        c.beginPath(); c.moveTo(left,yy); c.lineTo(w,yy); c.stroke();
      }
      c.beginPath();c.moveTo(left,mid);
      let last=mid;
      for(const p of s.trend){
        const x=left+p.x*(w-left-1);c.lineTo(x,last);last=y(p.y);c.lineTo(x,last);
      }
      c.strokeStyle=token("primary");c.lineWidth=2;c.stroke();c.lineTo(w,mid);c.closePath();
      const g=c.createLinearGradient(0,0,0,h);
      g.addColorStop(0,"#ea580c63");g.addColorStop(.5,"#ea580c08");g.addColorStop(1,"#ea580c63");c.fillStyle=g;c.fill();
    }}/>
    <View class="flex-row justify-between">
      <Text class="text-xs text-muted-foreground">{s.start}</Text>
      <Text class="text-xs text-muted-foreground">{s.today}</Text>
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
      c.strokeStyle=colors()[i%colors().length];
      c.beginPath();c.arc(r,r,r*.84,start,end);c.stroke();start=end;
    });
  }}/>;
}
