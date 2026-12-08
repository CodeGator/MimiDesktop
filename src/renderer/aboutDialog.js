/**
 * The About box: Application, Contributors, License and Open Source tabs, laid out like Dunbrec's.
 * Everything is put in as text, never as HTML. Loaded before renderer.js.
 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  let components = [];
  let selected = null;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  /** A link that opens in the web browser. */
  function link(url, text, className) {
    const node = element('a', className, text);
    node.href = url;
    node.addEventListener('click', (e) => {
      e.preventDefault();
      window.app.openExternal(url);
    });
    return node;
  }

  function showTab(name) {
    for (const tab of document.querySelectorAll('[data-about-tab]')) {
      const chosen = tab.dataset.aboutTab === name;
      tab.setAttribute('aria-selected', String(chosen));
      $(`aboutPanel-${tab.dataset.aboutTab}`).hidden = !chosen;
    }
  }

  function fillContributors(groups) {
    const list = $('aboutContributors');
    list.replaceChildren();
    for (const group of groups) {
      const count = group.heading === 'People' ? ` (${group.people.length})` : '';
      list.append(element('h3', '', `${group.heading}${count}`));
      const names = element('ul', 'about-names');
      for (const who of group.people) {
        const item = element('li');
        const name = who.url ? link(who.url, who.shown) : element('span', '', who.shown);
        name.title = who.about;
        item.append(name);
        names.append(item);
      }
      list.append(names);
    }
  }

  function showComponent(component) {
    selected = component;
    const detail = $('aboutComponent');
    detail.replaceChildren();
    for (const button of $('aboutComponentList').querySelectorAll('button')) {
      button.setAttribute('aria-current', String(button.component === component));
    }
    if (!component) return;
    detail.append(element('h3', '', `${component.name}  ${component.version}`));
    if (component.link) detail.append(link(component.link, `${component.link} ↗`, 'about-link'));
    if (component.description) detail.append(element('p', '', component.description));
    detail.append(element('p', 'about-muted', `License: ${component.license || 'see below'}`));
    detail.append(element('pre', 'about-text', component.text || 'No license file was found.'));
  }

  function listComponents() {
    const needle = $('aboutFilter').value.trim().toLowerCase();
    const shown = components.filter(
      (c) => !needle || c.name.toLowerCase().includes(needle) || c.license.toLowerCase().includes(needle)
    );
    const list = $('aboutComponentList');
    list.replaceChildren();
    for (const component of shown) {
      const button = element('button', '', `${component.name}  ${component.version}`);
      button.type = 'button';
      button.title = component.name;
      button.component = component;
      button.addEventListener('click', () => showComponent(component));
      list.append(button);
    }
    if (!shown.length) list.append(element('p', 'about-muted', 'Nothing found.'));
    showComponent(shown.includes(selected) ? selected : shown[0] ?? null);
  }

  /** @param {Object} data - from the main process: name, version, iconDataUrl and getAboutInfo(). */
  function show(data) {
    const icon = $('aboutIcon');
    icon.hidden = !data.iconDataUrl;
    if (data.iconDataUrl) icon.src = data.iconDataUrl;
    $('aboutDialogTitle').textContent = `About ${data.name}`;
    $('aboutName').textContent = data.name;
    $('aboutVersion').textContent = `Version ${data.version}`;
    $('aboutCopyright').textContent = `© 2002 - ${new Date().getFullYear()} by CodeGator.`;
    fillContributors(data.contributors ?? []);
    // The file's lines are joined within each paragraph, to wrap to the box.
    $('aboutLicense').textContent = (data.license ?? '')
      .split(/\r?\n\r?\n/)
      .map((paragraph) => paragraph.replace(/\r?\n/g, ' '))
      .join('\n\n');
    components = data.components ?? [];
    selected = null;
    $('aboutFilter').value = '';
    listComponents();
    showTab('application');
    const dialog = $('aboutDialog');
    if (!dialog.open) dialog.showModal();
    dialog.focus(); // rather than ringing the close button
  }

  for (const tab of document.querySelectorAll('[data-about-tab]')) {
    tab.addEventListener('click', () => showTab(tab.dataset.aboutTab));
  }
  $('aboutFilter').addEventListener('input', listComponents);
  $('btnCloseAbout').addEventListener('click', () => $('aboutDialog').close());
  $('aboutSourceLink').addEventListener('click', (e) => {
    e.preventDefault();
    window.app.openExternal('https://github.com/CodeGator/MimiDesktop');
  });

  window.MimiAbout = { show };
})();
