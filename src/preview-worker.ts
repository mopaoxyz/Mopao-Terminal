export default {
  async fetch(request:Request,env:{ASSETS:{fetch:(request:Request)=>Promise<Response>}}){
    if(new URL(request.url).pathname.startsWith('/api/'))return Response.json({error:'preview_only',message:'Public preview. Live services are not enabled.'},{status:503});
    const response=await env.ASSETS.fetch(request);
    if(!response.headers.get('content-type')?.includes('text/html'))return response;
    const html=(await response.text()).replace('</body>','<aside style="position:fixed;z-index:2147483647;top:0;left:50%;transform:translateX(-50%);padding:7px 18px;border-radius:0 0 10px 10px;background:#254d64;color:white;font:12px system-ui;pointer-events:none">Mopao Preview · Live trading and deposits are unavailable</aside></body>');
    const headers=new Headers(response.headers);headers.delete('content-length');
    headers.set('Content-Security-Policy',"connect-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'self'");
    headers.set('Cache-Control','no-store');
    headers.set('X-Robots-Tag','noindex');
    return new Response(html,{status:response.status,headers});
  }
};
