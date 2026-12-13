'use strict';
function envKey(){for(const n of Object.keys(process.env)){const k=n.replace(/[^a-z0-9]/gi,'').toUpperCase();if(k==='GEMINIAPIKEY'||k==='OPENAIAPIKEY'){const v=(process.env[n]||'').trim();if(v)return v;}}return '';}
const API_KEY=envKey();
const MODEL=(process.env.GEMINI_MODEL||'gemini-3.5-flash-lite').trim();
module.exports=async(req,res)=>{
  if(req.method!=='POST')return res.status(405).json({error:'Method not allowed: '+req.method});
  let body=req.body; if(typeof body==='string'){try{body=JSON.parse(body);}catch{body={};}}
  const audio=body&&body.audio, mime=(body&&body.mime)||'audio/webm';
  if(!audio||typeof audio!=='string')return res.status(400).json({error:'Awaz nahi mili.'});
  if(!API_KEY)return res.status(500).json({error:'API key nahi lagi.'});
  try{
    const r=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+MODEL+':generateContent',{
      method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':API_KEY},
      body:JSON.stringify({contents:[{parts:[
        {text:'Transcribe this audio exactly in the language spoken. Urdu speech = Urdu script. English speech = English. Roman Urdu speech = Roman Urdu. Reply with only the transcription, nothing else.'},
        {inline_data:{mime_type:mime,data:audio}}
      ]}],generationConfig:{temperature:0}})
    });
    const data=await r.json().catch(()=>({}));
    if(!r.ok){console.error('transcribe error',r.status,JSON.stringify(data).slice(0,300));return res.status(502).json({error:'Awaz samajh nahi aayi, dobara bolo.'});}
    const parts=(((data.candidates||[])[0]||{}).content||{}).parts||[]; const text=parts.map(p=>p.text||'').join('').trim();
    return res.status(200).json({text});
  }catch(e){console.error(e);return res.status(502).json({error:'Awaz samajh nahi aayi, dobara bolo.'});}
};
