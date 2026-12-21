(function(){
  var KEY='lz.starkIntro.seen.v2';
  /* t238u: never show the Stark intro popup on open or login. The article stays in Updates. */
  return;
  if(/[?&]nointro\b/.test(location.search)) return;
  function el(h){var d=document.createElement('div');d.innerHTML=h.trim();return d.firstChild;}
  function bindVideo(vb,v){
    v.setAttribute('playsinline','');
    v.setAttribute('webkit-playsinline','');
    v.setAttribute('controlslist','nodownload nofullscreen noremoteplayback noplaybackrate');
    v.controls=false;
    v.disablePictureInPicture=true;
    v.preload='none';
    var busy=false;
    function setPlaying(on){vb.classList.toggle('playing',!!on);}
    function playVid(){
      if(busy) return; busy=true;
      var p=v.play();
      function ok(){setPlaying(true);busy=false;}
      function fail(){
        v.muted=true;
        var p2=v.play();
        if(p2&&p2.then) p2.then(function(){setPlaying(true);busy=false;setTimeout(function(){try{v.muted=false;}catch(e){}},80);}).catch(function(){setPlaying(false);busy=false;});
        else {ok();setTimeout(function(){try{v.muted=false;}catch(e){}},80);}
      }
      if(p&&p.then) p.then(ok).catch(fail); else ok();
    }
    function toggle(e){
      if(e){e.preventDefault();e.stopPropagation();}
      if(v.paused) playVid(); else {v.pause();setPlaying(false);}
    }
    vb.addEventListener('pointerdown',toggle,{passive:false});
    vb.addEventListener('keydown',function(e){if(e.key==='Enter'||e.key===' '){toggle(e);}});
    vb.tabIndex=0;
    v.addEventListener('ended',function(){setPlaying(false);try{v.currentTime=0;}catch(e){}});
    v.addEventListener('pause',function(){if(!v.ended) setPlaying(false);});
    v.addEventListener('play',function(){setPlaying(true);});
  }
  function show(){
    var ov=el('<div class="lzsi-ov" role="dialog" aria-modal="true" aria-label="Introducing Lokizen 4 Stark"><div class="lzsi-md"><div class="lzsi-sc">'+
    '<div class="lzsi-vid" role="button" aria-label="Play or pause the film"><video playsinline webkit-playsinline preload="none" controlslist="nodownload nofullscreen noremoteplayback" disablepictureinpicture poster="/media/stark-intro-poster.jpg"><source src="/media/stark-intro.mp4" type="video/mp4"></video><div class="lzsi-play" aria-hidden="true"><svg width="30" height="30" viewBox="0 0 24 24" fill="#022015"><path d="M6 4l14 8-14 8z"/></svg></div></div>'+
    '<div class="lzsi-body" id="lzsiArticle"></div></div>'+
    '<div class="lzsi-ft"><button class="lzsi-go" type="button">Continue</button></div></div></div>');
    document.body.appendChild(ov);
    var body=ov.querySelector('#lzsiArticle');
    if(window.StarkArticle) StarkArticle.mount(body); else if(body) body.innerHTML='<p class="lzsi-lead">Loading article…</p>';
    var v=ov.querySelector('video'),vb=ov.querySelector('.lzsi-vid');
    bindVideo(vb,v);
    function close(){try{localStorage.setItem(KEY,String(Date.now()));}catch(e){} try{v.pause();}catch(e){} ov.classList.remove('on');setTimeout(function(){ov.remove();},400);}
    ov.querySelector('.lzsi-go').onclick=close;
    requestAnimationFrame(function(){ov.classList.add('on');});
  }
  if(document.readyState==='complete') setTimeout(show,700); else window.addEventListener('load',function(){setTimeout(show,700);});
})();
