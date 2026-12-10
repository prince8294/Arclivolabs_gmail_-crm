const key = process.env.GROQ_API_KEY?.trim();
async function probe() {
  if (!key) return 'missing Vercel key';
  try {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: {'Content-Type':'application/json', Authorization:'Bearer '+key},
      body: JSON.stringify({model:'openai/gpt-oss-20b',reasoning_effort:'low',max_completion_tokens:250,messages:[{role:'user',content:'Synthetic deployment connectivity test. Reply with OK.'}]}),
    });
    if (!res.ok) return 'HTTP '+res.status;
    const value = (await res.json()).choices?.[0]?.message?.content;
    return typeof value === 'string' && value.trim() ? 'passed (synthetic response)' : 'no model output';
  } catch { return 'connection failed'; }
}
console.log('GROQ_SMOKE:', await probe());
