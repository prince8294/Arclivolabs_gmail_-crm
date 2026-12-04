export const loginPage = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="theme-color" content="#eef4fc"><meta name="robots" content="noindex, nofollow"><title>Sign in | ArclivoLabs Mail CRM</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;min-height:100svh;display:grid;place-items:center;padding:24px;background:radial-gradient(ellipse at 15% 10%,#d9e8ff,transparent 55%),#f3f7fc;color:#132851;font:16px/1.55 system-ui,-apple-system,sans-serif}
main{width:min(100%,440px);padding:clamp(24px,7vw,40px);background:#fff;border:1px solid #dde7f5;border-radius:28px;box-shadow:0 20px 60px #203e7217;animation:appear .28s ease-out}
.brand{width:56px;height:56px;object-fit:contain;display:block;margin:0 0 18px}.tag{font-size:.72rem;text-transform:uppercase;letter-spacing:.12em;color:#28579d;font-weight:750}
h1{font-size:clamp(1.75rem,8vw,2.35rem);line-height:1.12;letter-spacing:-.045em;margin:8px 0 12px}p{margin:0;color:#445775}
button{width:100%;min-height:50px;margin:24px 0 14px;background:#154799;color:#fff;border:0;border-radius:14px;padding:12px;font:inherit;font-weight:700;cursor:pointer}button:hover{background:#103b80}button:focus-visible{outline:3px solid #4c73ae;outline-offset:3px}small{font-size:.82rem;color:#536484}
@keyframes appear{from{opacity:.4;transform:translateY(5px)}to{opacity:1;transform:none}}@media(prefers-reduced-motion:reduce){main{animation:none}}
</style></head><body><main><img class="brand" src="/brand.png" alt=""><div class="tag">Private workspace</div><h1>Sign in to Mail CRM</h1><p>Open your ArclivoLabs inbox, leads and follow-ups with your authorized Vercel account.</p><form action="/auth/workspace/login" method="post"><button type="submit">Sign in with Vercel</button></form><small>On a shared device, use a private tab or sign out of Vercel too when you finish.</small></main></body></html>`;
