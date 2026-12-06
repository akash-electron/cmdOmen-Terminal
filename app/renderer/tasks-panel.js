import { el, button, icon, showError } from './dom.js';

export function createTasksPanel(app, root) {
  const heading = el('div', 'section-heading'); heading.append(icon('tasks'), el('h2', '', 'Project tasks'), button('Refresh tasks', () => refresh(true), { glyph: 'arrow', className: 'icon-button' }));
  const tasksRoot = el('div', 'task-groups');
  const todoHeading = el('div', 'section-heading'); todoHeading.append(el('h3', '', 'To-dos'));
  const todoRoot = el('div', 'todo-list');
  const form = el('form', 'todo-form');
  const input = el('input'); input.placeholder = 'Add a to-do…'; input.maxLength = 500; input.setAttribute('aria-label', 'New project to-do');
  form.append(input, button('Add to-do', async () => { const pane = app.activePane(); if (!pane || !input.value.trim()) return; await window.omen.todos.add({ id: pane.id, text: input.value.trim() }); input.value = ''; await refreshTodos(pane.id); }, { glyph: 'plus', className: 'icon-button' }));
  form.addEventListener('submit', (event) => { event.preventDefault(); form.querySelector('button').click(); });
  root.append(heading, tasksRoot, todoHeading, todoRoot, form);
  let items = [], todos = [], directory = '', generation = 0, rootPath = '';
  async function reorder(from, to, paneId) {
    const ordered = [...todos]; const [item] = ordered.splice(from, 1); ordered.splice(to, 0, item);
    await window.omen.todos.reorder({ id: paneId, ids: ordered.map((todo) => todo.id) }); await refreshTodos(paneId);
  }
  async function refreshTodos(paneId) {
    const result = await window.omen.todos.list({ id: paneId });
    if (app.activePane()?.id !== paneId) return;
    todos = result.todos; todoRoot.replaceChildren();
    if (!todos.length) todoRoot.append(el('p', 'empty', 'Keep the next small thing here.'));
    todos.forEach((todo, index) => {
      const row = el('div', `todo-row${todo.done ? ' done' : ''}`); row.draggable = true;
      const check = el('input'); check.type = 'checkbox'; check.checked = todo.done; check.setAttribute('aria-label', `Complete ${todo.text}`);
      check.addEventListener('change', async () => { try { await window.omen.todos.toggle({ id: paneId, todoId: todo.id }); await refreshTodos(paneId); } catch (error) { showError(error); } });
      const label = el('span', 'todo-text', todo.text); label.tabIndex = 0; label.title = 'Option+Up/Down to reorder';
      label.addEventListener('keydown', (event) => { if (event.altKey && ['ArrowUp', 'ArrowDown'].includes(event.key)) { event.preventDefault(); reorder(index, Math.max(0, Math.min(todos.length - 1, index + (event.key === 'ArrowUp' ? -1 : 1))), paneId).catch(showError); } });
      row.append(check, label, button('Move to-do up', () => reorder(index, Math.max(0, index - 1), paneId), { glyph: 'down', className: 'icon-button up todo-move' }), button('Delete to-do', async () => { await window.omen.todos.remove({ id: paneId, todoId: todo.id }); await refreshTodos(paneId); }, { glyph: 'close', className: 'icon-button' }));
      row.addEventListener('dragstart', (event) => event.dataTransfer.setData('application/cmdomen-todo', String(index)));
      row.addEventListener('dragover', (event) => { if (event.dataTransfer.types.includes('application/cmdomen-todo')) event.preventDefault(); });
      row.addEventListener('drop', (event) => { event.preventDefault(); const value = event.dataTransfer.getData('application/cmdomen-todo'); if (/^\d+$/.test(value) && Number(value) < todos.length) reorder(Number(value), index, paneId).catch(showError); });
      todoRoot.append(row);
    });
  }
  async function refresh(force = false) {
    const pane = app.activePane(); if (!pane) return;
    if (!force && directory === pane.cwd) return;
    directory = pane.cwd; const token = ++generation; tasksRoot.replaceChildren(el('p', 'empty', 'Finding project tasks…'));
    try {
      const result = await window.omen.tasks.detect({ id: pane.id }); if (token !== generation || app.activePane()?.id !== pane.id) return;
      items = result.tasks; rootPath = result.root; app.projectRoot = result.root;
      tasksRoot.replaceChildren();
      if (!items.length) tasksRoot.append(el('p', 'empty', 'Add a package script, Makefile, or recipe to see it here.'));
      for (const source of [...new Set(items.map((task) => task.source))]) {
        const group = el('div', 'task-group'); group.append(el('h3', 'task-source', source));
        for (const task of items.filter((task) => task.source === source)) {
          const row = el('div', 'task-row'); const name = el('div', 'task-name'); name.append(el('span', '', task.name), el('code', '', task.command));
          row.append(name, button('Run task', () => app.runTask(task), { glyph: 'play', className: 'icon-button', title: `Run ${task.name} in a new split` }), button('Insert task', () => app.insert(task.command), { glyph: 'arrow', className: 'icon-button' })); group.append(row);
        }
        tasksRoot.append(group);
      }
      await refreshTodos(pane.id);
    } catch (error) { if (token === generation) { directory = ''; tasksRoot.replaceChildren(el('p', 'danger', error.message)); } }
  }
  return { refresh, get items() { return items; }, get root() { return rootPath; } };
}
