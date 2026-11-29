export function compactPrice(value:number){
 if(!Number.isFinite(value))return '—';
 // Chart ticks near zero carry float noise (2e-20), which is zero for any real price.
 if(Math.abs(value)<1e-15)return '0';
 const n=Math.abs(value),sign=value<0?'−':'';
 if(n>=.0001)return sign+new Intl.NumberFormat('en-US',{maximumSignificantDigits:6}).format(n);
 const [mantissa,exponent]=n.toExponential(3).split('e');
 const zeros=Math.max(0,-Number(exponent)-1);
 const subscript=String(zeros).replace(/\d/g,d=>'₀₁₂₃₄₅₆₇₈₉'[Number(d)]);
 return sign+'0.0'+subscript+mantissa.replace('.','').replace(/0+$/,'');
}
