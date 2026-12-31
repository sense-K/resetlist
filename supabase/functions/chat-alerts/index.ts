import {createClient} from 'npm:@supabase/supabase-js@2'
import webpush from 'npm:web-push@3.6.7'
const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
Deno.serve(async req=>{
 if(req.method!=='POST')return new Response(null,{status:405})
 const {token}=await req.json()
 if(typeof token!=='string'||token.length!==36)return new Response(null,{status:403})
 const {data,error}=await db.rpc('rl_dispatch',{p_token:token,p_keys:webpush.generateVAPIDKeys()})
 if(error||!data)return new Response(null,{status:403})
 webpush.setVapidDetails('mailto:noreply@resetlist.kr',data.keys.publicKey,data.keys.privateKey)
 const attempts:Promise<unknown>[]=[]
 for(const j of data.jobs){
   const url='https://resetlist.kr/chat/?id='+encodeURIComponent(j.room)
   if(j.sub)attempts.push(webpush.sendNotification(j.sub,JSON.stringify({room:j.room}),{TTL:3600,timeout:6000}))
   if(j.email)attempts.push((async()=>{
     const {data:{user}}=await db.auth.admin.getUserById(j.user)
     if(!user?.email||!user.email_confirmed_at)return
     const result=await fetch('https://api.resend.com/emails',{method:'POST',headers:{'Authorization':'Bearer '+Deno.env.get('RESEND_API_KEY'),'Content-Type':'application/json','Idempotency-Key':'chat-'+j.room+'-'+j.seq+'-'+j.user},
       body:JSON.stringify({from:'리세리스트 <noreply@resetlist.kr>',to:[user.email],subject:'[리세리스트] 확인하지 않은 거래 메시지가 있어요',text:'거래 내용을 리세리스트에서 확인해 주세요.\n'+url+'\n\n채팅 목록의 알림 설정에서 이메일 알림을 끌 수 있어요.'})})
     if(!result.ok)throw new Error('delivery failed')
   })())
 }
 const results=await Promise.allSettled(attempts)
 return Response.json({attempts:results.length,failed:results.filter(r=>r.status==='rejected').length})
})
