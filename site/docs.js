fetch('/api/state').then((r) => r.json()).then((s) => {
  const x = (a) => `<a class="txt" href="https://robinhoodchain.blockscout.com/address/${a}" target="_blank" rel="noopener"><code>${a}</code></a>`, c = s.contracts, later = 'Posted at launch';
  document.getElementById('addr').innerHTML = [['Network', 'Robinhood Chain, chain ID 4663'], ['$VIGIL', s.ca ? x(s.ca) : later], ['Desk', c ? x(c.desk) : later], ['Watch House', c ? x(c.watch) : later], ['Pyre', c ? x(c.pyre) : later], ['NYSE clock', c ? x(c.clock) : later], ['USDG', x(s.usdg)]].map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join('');
}).catch(() => {});
