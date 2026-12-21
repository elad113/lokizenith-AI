/* Live refresh for the admin suite — memory-only /api/admin/overview, poll only while the panel is visible. */
(function(){
  let timer = 0;
  function isOpen(){
    const m = document.getElementById('adminDashboardModal');
    return m && !m.hidden && !document.hidden;
  }
  function tick(){
    if (!isOpen()){ if (timer){ clearInterval(timer); timer=0; } return; }
    if (window.LZAuth && typeof LZAuth._refreshAdminOverview === 'function'){
      LZAuth._refreshAdminOverview();
    }
  }
  window.LZAdminLive = {
    start(){
      if (timer) clearInterval(timer);
      timer = setInterval(tick, 8000);
    },
    stop(){ if (timer){ clearInterval(timer); timer=0; } }
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) window.LZAdminLive.stop();
    else if (isOpen()) window.LZAdminLive.start();
  });
  document.addEventListener('click', (e) => {
    if (e.target && e.target.closest && e.target.closest('#adminPanelBtn')) setTimeout(() => window.LZAdminLive.start(), 400);
    if (e.target && e.target.closest && e.target.closest('#adminDashboardModal') && e.target.closest('[data-close]')) window.LZAdminLive.stop();
  });
})();
