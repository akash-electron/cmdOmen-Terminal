import { el, button, icon, showError } from './dom.js';
import { reorderWithMotion, collapseRow } from './motion.js';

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
  let items = [], todos = [], directory = '', generation = 0, rootPath = '', todoRootPath = '';
  const todoRows = new Map(), collapsedSources = new Set();
  let todoGeneration = 0, draggedTodo = null;
  async function reorder(from, to, paneId) {
    const ordered = [...todos]; const [item] = ordered.splice(from, 1); ordered.splice(to, 0, item);
    await window.omen.todos.reorder({ id: paneId, ids: ordered.map((todo) => todo.id) }); await refreshTodos(paneId);
  }
  // Inline edit: Enter or leaving the field saves, Esc cancels.
  function editTodo(row, todoId) {
    const label = row.querySelector('.todo-text'); if (!label || row.querySelector('.todo-edit-input')) return;
    const original = label.textContent;
    const field = el('input', 'todo-edit-input'); field.value = original; field.maxLength = 500; field.setAttribute('aria-label', 'Edit to-do');
    row.draggable = false; label.replaceWith(field); field.focus(); field.select();
    let done = false;
    const finish = async (save) => {
      if (done) return; done = true;
      const value = field.value.trim();
      field.replaceWith(label); row.draggable = true; label.focus();
      if (!save || !value || value === original) return;
      label.textContent = value;
      try { await window.omen.todos.edit({ id: row.paneId, todoId, text: value }); await refreshTodos(row.paneId); }
      catch (error) { label.textContent = original; showError(error); }
    };
    field.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); finish(true); }
      else if (event.key === 'Escape') { event.preventDefault(); finish(false); }
    });
    field.addEventListener('blur', () => finish(true));
  }
  async function refreshTodos(paneId) {
    const token = ++todoGeneration;
    const result = await window.omen.todos.list({ id: paneId });
    if (token !== todoGeneration || app.activePane()?.id !== paneId) return;
    if (todoRootPath !== result.root) { todoRoot.replaceChildren(); todoRows.clear(); todoRootPath = result.root; }
    todos = result.todos;
    todoRoot.querySelector('.empty')?.remove();
    for (const [id, row] of todoRows) if (!todos.some((todo) => todo.id === id)) { todoRows.delete(id); void collapseRow(row); }
    reorderWithMotion(todoRoot, () => todos.forEach((todo, index) => {
      let row = todoRows.get(todo.id);
      if (!row) {
        row = el('div', 'todo-row'); row.draggable = true; row.dataset.todo = todo.id; todoRows.set(todo.id, row);
        const checkLabel = el('label', 'todo-check');
        const check = el('input'); check.type = 'checkbox'; const mark = icon('check'); checkLabel.append(check, mark);
        check.addEventListener('change', async () => {
          check.disabled = true; row.classList.toggle('done', check.checked);
          try { await window.omen.todos.toggle({ id: row.paneId, todoId: todo.id }); await refreshTodos(row.paneId); }
          catch (error) { row.classList.toggle('done', !check.checked); check.checked = !check.checked; showError(error); }
          finally { check.disabled = false; }
        });
        const label = el('span', 'todo-text'); label.tabIndex = 0; label.title = 'Option+Up/Down to reorder';
        const move = (delta) => { const from = todos.findIndex((item) => item.id === todo.id); return reorder(from, Math.max(0, Math.min(todos.length - 1, from + delta)), row.paneId); };
        label.addEventListener('keydown', (event) => {
          if (event.altKey && ['ArrowUp', 'ArrowDown'].includes(event.key)) { event.preventDefault(); move(event.key === 'ArrowUp' ? -1 : 1).catch(showError); }
          else if (event.key === 'Enter' || event.key === 'F2') { event.preventDefault(); editTodo(row, todo.id); }
        });
        label.addEventListener('dblclick', () => editTodo(row, todo.id));
        label.title = 'Double-click or Enter to edit · Option+Up/Down to reorder';
        row.append(checkLabel, label, button('Edit to-do', () => editTodo(row, todo.id), { glyph: 'pencil', className: 'icon-button todo-edit' }), button('Move to-do up', () => move(-1), { glyph: 'down', className: 'icon-button up todo-move' }), button('Delete to-do', async () => {
          const paneId = row.paneId; row.inert = true;
          try { await window.omen.todos.remove({ id: paneId, todoId: todo.id }); todoRows.delete(todo.id); await collapseRow(row); await refreshTodos(paneId); }
          catch (error) { row.inert = false; throw error; }
        }, { glyph: 'close', className: 'icon-button' }));
        row.addEventListener('dragstart', (event) => { draggedTodo = todo.id; event.dataTransfer.setData('application/cmdomen-todo', todo.id); event.dataTransfer.effectAllowed = 'move'; row.classList.add('dragging'); });
        row.addEventListener('dragend', () => { draggedTodo = null; row.classList.remove('dragging'); void refreshTodos(row.paneId); });
        row.addEventListener('dragover', (event) => {
          if (!draggedTodo || draggedTodo === todo.id || !event.dataTransfer.types.includes('application/cmdomen-todo')) return;
          event.preventDefault(); const moving = todoRows.get(draggedTodo); if (!moving) return;
          const after = event.clientY > row.getBoundingClientRect().top + row.offsetHeight / 2;
          reorderWithMotion(todoRoot, () => todoRoot.insertBefore(moving, after ? row.nextSibling : row), '.todo-row');
        });
        row.addEventListener('drop', (event) => {
          event.preventDefault();
          if (!todos.some((item) => item.id === event.dataTransfer.getData('application/cmdomen-todo'))) return;
          const ids = [...todoRoot.querySelectorAll('.todo-row')].map((node) => node.dataset.todo).filter((id) => todoRows.has(id));
          window.omen.todos.reorder({ id: row.paneId, ids }).then(() => refreshTodos(row.paneId)).catch(showError);
        });
      }
      row.paneId = paneId; row.classList.toggle('done', todo.done);
      const check = row.querySelector('input'); check.checked = todo.done; check.setAttribute('aria-label', `Complete ${todo.text}`);
      const text = row.querySelector('.todo-text'); if (text) text.textContent = todo.text;
      row.querySelector('.todo-move').disabled = index === 0;
      const current = todoRoot.children[index]; if (current !== row) todoRoot.insertBefore(row, current || null);
    }), '.todo-row');
    if (!todos.length) todoRoot.append(el('p', 'empty', 'Keep your next step here. Add a to-do below.'));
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
        const group = el('div', 'task-group'); group.classList.toggle('collapsed', collapsedSources.has(source));
        const toggle = button(source, () => {
          const collapsed = group.classList.toggle('collapsed'); toggle.setAttribute('aria-expanded', String(!collapsed)); body.inert = collapsed;
          if (collapsed) collapsedSources.add(source); else collapsedSources.delete(source);
        }, { glyph: 'down', className: 'task-source' }); toggle.setAttribute('aria-expanded', String(!collapsedSources.has(source)));
        const body = el('div', 'task-group-body'), inner = el('div', 'task-group-inner'); body.id = `tasks-${source}`; body.inert = collapsedSources.has(source); toggle.setAttribute('aria-controls', body.id); body.append(inner); group.append(toggle, body);
        for (const task of items.filter((task) => task.source === source)) {
          const row = el('div', 'task-row'); const name = el('div', 'task-name'); name.append(el('span', '', task.name), el('code', '', task.command));
          row.append(name, button('Run task', () => app.runTask(task), { glyph: 'play', className: 'icon-button', title: `Run ${task.name} in a new split` }), button('Insert task', () => app.insert(task.command), { glyph: 'arrow', className: 'icon-button', title: `Insert ${task.name} for review` })); inner.append(row);
        }
        tasksRoot.append(group);
      }
      await refreshTodos(pane.id);
    } catch (error) { if (token === generation) { directory = ''; tasksRoot.replaceChildren(el('p', 'danger', error.message)); } }
  }
  return { refresh, get items() { return items; }, get root() { return rootPath; } };
}
