() => { const vis=e=>e.offsetParent!==null, lab=e=>(e.labels?.[0]?.innerText||e.getAttribute('aria-label')||e.placeholder||e.name||e.id||'').trim().slice(0,70);
  const req=[...document.querySelectorAll('input,select,textarea')].filter(e=>vis(e)&&e.type!=='hidden'&&(e.required||e.getAttribute('aria-required')==='true'));
  const empty=req.filter(e=>/checkbox|radio/.test(e.type)?!document.querySelector(`[name="${CSS.escape(e.name)}"]:checked`):!e.value);
  // CAPTCHA = a challenge the user can see; invisible reCAPTCHA v3 / Enterprise (corner badge ~256x60, size=invisible anchor, off-screen bframe) is not one.
  const shown=e=>{ if(e.closest('.grecaptcha-badge')||/[?&]size=invisible/.test(e.src||''))return false; const r=e.getBoundingClientRect(), s=getComputedStyle(e);
    return s.visibility!=='hidden'&&s.display!=='none'&&r.width>=100&&r.height>=60&&r.bottom>0&&r.top<innerHeight+2000&&r.right>0; };
  return { url: location.href.slice(0,150), title: document.title.slice(0,80),
    emptyRequired: [...new Set(empty.map(lab))].slice(0,30),
    panel: document.querySelector('[data-brightstar-autofill-panel]')?.innerText.slice(0,800),
    captcha: [...document.querySelectorAll('iframe[src*="recaptcha"],iframe[src*="hcaptcha"],iframe[src*="challenges.cloudflare.com"],#turnstile-container,.cf-turnstile')].some(shown),
    buttons: [...document.querySelectorAll('button,input[type=submit],a[role=button]')].filter(vis).map(b=>(b.innerText||b.value||'').trim()).filter(Boolean).slice(0,15) }; }
