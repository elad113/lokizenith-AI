(() => {
  const launch = {
    title: 'Meet Ultron 4.1',
    video: '/ultron41.mp4',
    article: `Imagine you’re building a gallery in Eureka World. You want visitors to touch a painting to turn on a light. Start by describing that moment to Ultron 4.1. Include what should happen when a second visitor arrives, or when the exhibit resets.

Keep the details that matter

With private memory enabled, ask Ultron to remember that you build for OpenSimulator and prefer short comments in your scripts. For details that change, turn on web search and ask for current documentation with sources. Check those sources against your region’s settings.

Go from a conversation to LokiCode

Choose LSL in LokiCode and try this request.

“Write an OpenSim script for a linked gallery lamp. When a visitor touches the frame, light the lamp for 20 seconds. Another touch should restart the countdown. Reset to off when the object is rezzed.”

Tell LokiCode which link is the lamp. It can plan larger programs in sections, check drafts for errors and revise your existing code. If a script behaves differently on the grid, bring back the exact error, simulator version and steps that triggered it. Test in a copy of the exhibit before you open it to visitors.

Explore the results

Working with a table of visits? Ask Ultron for an interactive chart of visits by hour, then use LokiCode to draft a Python summary or a JavaScript display. Ask it to handle missing rows and empty days so you can check the result against your original data.`
  };
  const queue = [];
  function present() {
    const item = queue[0];
    if (!item) return;
    const dialog = document.createElement('dialog');
    dialog.className = 'launch41';
    dialog.setAttribute('aria-labelledby','launch41Title');
    dialog.innerHTML = '<button aria-label="Close announcement" autofocus>×</button><article><h2 id="launch41Title"></h2></article>';
    const article = dialog.querySelector('article');
    article.firstChild.textContent = item.title;
    if (item.video) {
      const player = document.createElement('video');
      player.controls = player.playsInline = true;
      player.preload = 'none';
      player.referrerPolicy = 'no-referrer';
      if (item === launch) player.poster = '/ultron41.jpg';
      player.src = item.video;
      dialog.insertBefore(player, article);
    }
    for (const block of item.article.split(/\n\s*\n/)) {
      const p = document.createElement(item === launch && block.length < 45 ? 'h3' : 'p');
      p.dir = 'auto';
      p.textContent = block;
      article.append(p);
    }
    dialog.querySelector('button').onclick = () => dialog.close();
    dialog.onclose = () => {
      dialog.querySelector('video')?.pause();
      dialog.remove();
      queue.shift();
      present();
    };
    document.body.append(dialog);
    dialog.showModal();
  }
  window.showLaunch41 = (item = launch) => {
    if (queue.push(item) === 1) present();
  };
})();
