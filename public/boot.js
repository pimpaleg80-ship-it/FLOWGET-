(function () {
  try {
    var path = window.location.pathname;
    var isAdmin = path === '/admin' || path.indexOf('/admin/') === 0;
    document.documentElement.setAttribute('data-fg-boot', 'light');
    document.documentElement.style.backgroundColor = isAdmin ? '#efefed' : '#ffffff';
  } catch (e) {}
})();
