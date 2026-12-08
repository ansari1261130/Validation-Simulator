'use strict';
const moduleButtons = { pivot: 'navModels', files: 'navFiles', semantic: 'navSemantic', notebooks: 'navNotebooks', pipelines: 'navPipelines' };
for (const [id, moduleId] of [['navModels', 'modelModule'], ['navFiles', 'fileModule'], ['navSemantic', 'semanticModule'], ['navNotebooks', 'notebookModule'], ['navPipelines', 'pipelineModule']]) {
  $(`#${id}`).addEventListener('click', () => {
    for (const name of ['modelModule', 'fileModule', 'semanticModule', 'notebookModule', 'pipelineModule']) $(`#${name}`).hidden = name !== moduleId;
    $('#modelActions').hidden = moduleId !== 'modelModule';
    for (const button of document.querySelectorAll('.module-nav button')) {
      const active = button.id === id;
      button.setAttribute('aria-pressed', String(active));
      button.classList.toggle('active', active);
    }
    const module = Object.keys(moduleButtons).find((key) => moduleButtons[key] === id);
    if (window.parent !== window) window.parent.postMessage({ type: 'validationSimulator.moduleChanged', module }, '*');
  });
}

const initialModule = new URLSearchParams(location.search).get('module');
window.addEventListener('message', (event) => {
  if (window.parent === window || event.source !== window.parent || event.data?.type !== 'validationSimulator.selectModule') return;
  if (Object.hasOwn(moduleButtons, event.data.module)) $(`#${moduleButtons[event.data.module]}`).click();
});
$(`#${moduleButtons[initialModule] || 'navModels'}`).click();
