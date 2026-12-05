// One iframe owns the editor, its live solver, and its analysis worker pool.
export function mount(host) {
  const {w, storage, signal} = host;
  const session = host.session(), owner = storage.workspaceOwner();
  const element = document.createElement('div');
  element.className = 'window-content';
  element.style.cssText = 'display:flex;flex-direction:column;min-height:0;overflow:hidden';
  const frame = document.createElement('iframe');
  frame.style.cssText = 'width:100%;flex:1;min-height:0;border:0';
  frame.title = 'Analog Workbench schematic editor';
  frame.sandbox = 'allow-scripts allow-same-origin allow-downloads allow-modals';
  const status = document.createElement('div');
  status.setAttribute('role', 'status');
  const state = w.analogWorkbench = {path:null, hasChanges:() => writing || !!editor?.dirty()};
  w.ownerSub = owner;
  let disposed = false, writing = false, editor;
  function check(context) {
    if (disposed || signal.aborted || host.session() !== session || storage.workspaceOwner() !== owner ||
        (context && (!context.valid() || context.owner !== owner))) throw Error('This Files session has ended.');
  }
  async function read(initial = false) {
    check();
    const launch = initial ? w.launchContext : null;
    if (initial && !launch) return null;
    const path = launch?.path ?? await storage.pickWorkspaceFile({extensions:['.bsc','.cir','.asc','.kicad_sch'], signal});
    if (!path) return null;
    const context = await storage.workspaceFileContext();
    check(context);
    if (launch && launch.owner !== owner) throw Error('The file belongs to another session.');
    const file = await context.files.read(path.replace(/^\//,''), {signal});
    check(context);
    if (launch?.sha256 && launch.sha256 !== file.sha256) throw Error('The selected file changed. Open it again from Files.');
    return {path, data:file.data, sha256:file.sha256, revision:file.acceptedRevision};
  }
  async function write(text, suggested, extension, binding, destination) {
    check();
    if (writing) throw Error('A save is already in progress.');
    writing = true;
    try {
      let path = binding?.path ?? destination;
      if (!path) {
        path = await host.ui.prompt('File path', {title:extension === 'csv' ? 'Export sweep to Files' : 'Save circuit as',
          value:suggested, confirmLabel:'Save', signal});
        if (path === null) return null;
      }
      path = path.trim();
      if (!path || path.endsWith('/')) throw Error('Enter a file name.');
      if (!path.toLowerCase().endsWith('.' + extension)) path += '.' + extension;
      path = '/' + path.replace(/^\//,'');
      const context = await storage.workspaceFileContext();
      check(context);
      const result = await context.files.write(path.slice(1), new TextEncoder().encode(text), binding?.sha256 ?? null,
        {signal, previousRevision:binding?.revision ?? null});
      check(context);
      status.textContent = 'Saved ' + path + (context.files.temporary ? ' in guest Files. Download from Files to keep it after this session.' : ' in My files.');
      return {path, sha256:result.sha256, revision:result.acceptedRevision};
    } finally { writing = false; }
  }
  frame.workspace = {
    read, write, ready(api) { check(); editor = api; },
    changed(path) { check(); state.path = path; },
    message(text) { if (!disposed) status.textContent = text; }
  };
  frame.src = new URL('./native/workbench.html', import.meta.url).href;
  element.append(frame, status);
  if (host.commands) {
    const pathParameter = {path:{type:'string',minLength:1,maxLength:2048}};
    for (const [id, description, properties, action] of [
      ['inspect','Read the current filter measurement and file state.',{}, () => editor.inspect()],
      ['set-capacitance','Set C1 in nanofarads.',{nanofarads:{type:'number',exclusiveMinimum:0}}, args => editor.setCapacitance(args.nanofarads)],
      ['run-sweep','Run the AC sweep and measure the output cutoff.',{}, () => editor.run()],
      ['save','Save to the bound file or create a new .bsc at path.',pathParameter, args => editor.save(!!args.path,args.path)],
      ['export-sweep','Create a sweep CSV at path in Files.',pathParameter, args => editor.exportCsv(args.path)]
    ]) {
      host.onDispose(host.commands.register({id,description,parameters:{type:'object',properties,required:id==='set-capacitance'?['nanofarads']:[],additionalProperties:false}}, args => {
        check();
        if (!editor) throw Error('The editor is loading.');
        if (!args || Object.keys(args).some(k=>!Object.hasOwn(properties,k)) ||
            (args.path !== undefined && (typeof args.path !== 'string' || !args.path.trim() || args.path.length>2048))) throw Error('Invalid command arguments.');
        return action(args);
      }));
    }
  }
  return {element, dispose() {
    if (disposed) return;
    disposed = true;
    editor?.dispose();
    frame.remove();
    delete frame.workspace;
    delete state.hasChanges;
  }};
}
