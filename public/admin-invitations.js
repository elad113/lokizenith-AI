const PREFIX='/api/admin-invitations';

export function invitationControls(status){
  return {issue:status?.owner===true&&status.canIssue===true,revoke:status?.owner===true&&status.canIssue===true,
    redeem:status?.verified===true&&status.owner===false&&status.hasAccess===false,overview:status?.verified===true&&status.hasAccess===true};
}

export async function mountAdminInvitationPanel(root, request){
  const $=selector=>root.querySelector(selector);
  const call=(path,body)=>request(PREFIX+'/'+path,body===undefined?{}:{method:'POST',body:JSON.stringify(body)});
  const feedback=(message,error=false)=>{
    const node=$('[data-invite-feedback]');
    if(!node)return;
    node.textContent=message;
    node.className='lz-code-feedback '+(error?'err':'ok');
    node.hidden=false;
  };
  let clearIssuedCode=()=>{};
  const setCode=(code,expiresAt)=>{
    clearIssuedCode();
    const node=$('[data-invite-issued]');
    if(!node||!root.isConnected)return;
    node.hidden=false;
    $('[data-invite-copy]').value=code;
    $('[data-invite-expiry]').textContent='Expires '+new Date(expiresAt).toLocaleTimeString()+'. Share privately only with the verified recipient.';
    const modal=root.closest('#codesModal');
    let observer, timer;
    function clear(){
      $('[data-invite-copy]')?.setAttribute('value','');
      const input=$('[data-invite-copy]');
      if(input)input.value='';
      node.hidden=true;
      observer?.disconnect();clearTimeout(timer);
    }
    clearIssuedCode=clear;
    timer=setTimeout(clear,Math.min(10*60_000,Math.max(0,expiresAt-Date.now())));
    if(modal&&typeof MutationObserver!=='undefined'){
      observer=new MutationObserver(()=>{if(modal.hidden||!root.isConnected)clear();});
      observer.observe(modal,{attributes:true,attributeFilter:['hidden','class'],childList:true,subtree:true});
    }
  };
  async function render(){
    clearIssuedCode();
    root.innerHTML='<p role="status">Checking invitation access…</p>';
    let status;
    try{status=await call('status');}
    catch(e){if(root.isConnected)root.textContent=e.message||'Admin invitations are unavailable.';return;}
    if(!root.isConnected)return;
    const controls=invitationControls(status);
    root.innerHTML=`<p class="lz-code-desc">An Admin Dev Code grants read-only access to aggregate account and activity counts. They do not grant data access, account management, or owner controls.</p>
      ${!status.verified&&!status.owner?'<p>Sign in with Continue with Google on Lokizenith or confirm your address in Settings → Account before using an Admin Dev Code.</p>':''}
      ${status.owner&&!status.canIssue?'<p>To create a Dev Code or revoke access, sign in again with the verified owner Google account. Owner sessions must be less than 15 minutes old.</p>':''}
      ${controls.issue?`<form data-invite-owner>
        <label>Recipient’s verified email <input type="email" name="email" maxlength="254" autocomplete="off" required></label>
        <p class="lz-code-desc">This binds the code to an existing verified account for ten minutes. The recipient may first need to sign in with Continue with Google on Lokizenith or confirm their email in Settings → Account.</p>
        <div class="lz-code-form"><button type="submit" value="issue" class="btn-primary">Create Dev Code</button>
        <button type="submit" value="revoke" class="btn-ghost">Revoke invitation or access</button></div>
      </form><div data-invite-issued hidden><label>One-time Dev Code <input data-invite-copy type="text" readonly autocomplete="off" spellcheck="false"></label>
      <p data-invite-expiry></p><button type="button" data-copy-issued>Copy code</button></div>`:''}
      ${controls.redeem?`<form class="lz-code-form" data-invite-recipient>
        <label>One-time Dev Code <input type="password" name="code" placeholder="LZAI_…" autocomplete="off" maxlength="48" required></label>
        <button type="submit" class="btn-primary">Redeem Dev Code</button></form>`:''}
      ${controls.overview?`<button type="button" class="btn-primary" data-invite-overview>Open Admin Overview</button><section data-invite-stats hidden></section>`:''}
      <div data-invite-feedback role="status" hidden></div>`;
    const owner=$('[data-invite-owner]');
    if(owner)owner.onsubmit=async e=>{
      e.preventDefault();
      const op=e.submitter?.value||'issue', email=owner.elements.email.value.trim();
      const submitters=Array.from(owner.querySelectorAll('button[type=submit]'));
      if(op==='revoke'&&!window.confirm('Revoke the invitation or read-only access for '+email+'?'))return;
      submitters.forEach(button=>{button.disabled=true;});
      try{
        const result=await call(op,{email});
        if(!root.isConnected||root.closest('#codesModal')?.hidden)return;
        if(op==='issue'){setCode(result.code,result.expiresAt);feedback('Invitation created.');}
        else{clearIssuedCode();feedback('Invitation or access revoked.');}
      }catch(e){feedback(e.message||'Could not update the invitation.',true);}
      finally{submitters.forEach(button=>{button.disabled=false;});}
    };
    const recipient=$('[data-invite-recipient]');
    if(recipient)recipient.onsubmit=async e=>{
      e.preventDefault();
      const input=recipient.elements.code, button=recipient.querySelector('button');
      let code=input.value.trim();input.value='';button.disabled=true;
      try{await call('redeem',{code});code='';await render();feedback('Read-only Admin Overview access granted.');}
      catch(e){feedback(e.message||'Could not accept the invitation.',true);}
      finally{code='';button.disabled=false;}
    };
    const copy=$('[data-copy-issued]');
    if(copy)copy.onclick=async()=>{
      const input=$('[data-invite-copy]');
      if(!input?.value)return;
      try{await navigator.clipboard.writeText(input.value);feedback('Copied. Share the code privately with the intended recipient.');}
      catch{input.select();feedback('Copy the selected invitation manually.');}
    };
    const overview=$('[data-invite-overview]');
    if(overview)overview.onclick=async()=>{
      overview.disabled=true;
      const section=$('[data-invite-stats]');
      try{
        const counts=await call('overview');
        if(!section?.isConnected)return;
        section.textContent='Accounts: '+Number(counts.accounts).toLocaleString()+' · Online now: '+Number(counts.online).toLocaleString();
        section.hidden=false;
      }catch(e){if(section)section.hidden=true;feedback(e.message||'Overview unavailable.',true);}
      finally{overview.disabled=false;}
    };
  }
  await render();
}
