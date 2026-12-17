// Run inside a local VS Code Extension Development Host, not with node --test.
const assert = require('node:assert/strict');
const vscode = require('vscode');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
exports.run = async function run() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yepbd-test-'));
  const filename = path.join(dir, 'design.sv');
  const text = 'module c(input logic a); endmodule\nmodule top(input logic a); wire x; c u(a); c undriven(x); endmodule\n';
  await fs.writeFile(filename, text);
  try {
    const uri = vscode.Uri.file(filename);
    const doc = await vscode.workspace.openTextDocument(uri);
    const sourceEditor=await vscode.window.showTextDocument(doc);
    const diagramTabs=()=>vscode.window.tabGroups.all.flatMap(g=>g.tabs).filter(t=>t.input instanceof vscode.TabInputCustom&&t.input.viewType==='yepbd.blockDesign'&&t.input.uri.toString()===uri.toString());
    const atInstance=doc.positionAt(text.indexOf('u(a)'));
    sourceEditor.selection=new vscode.Selection(atInstance,atInstance);
    await vscode.commands.executeCommand('yepbd.reveal');
    assert.equal(diagramTabs().length,0,'Reveal does not open a new diagram');
    await vscode.commands.executeCommand('yepbd.open', uri);
    let tab;
    for (let i=0; i<50 && !tab; i++) {
      tab = vscode.window.tabGroups.all.flatMap(g=>g.tabs).find(t=>t.input instanceof vscode.TabInputCustom && t.input.viewType==='yepbd.blockDesign' && t.input.uri.toString()===uri.toString());
      if(!tab) await new Promise(resolve=>setTimeout(resolve,100));
    }
    assert.ok(tab, 'YepBD opens as an optional custom editor');
    let verificationFound=false;
    for(let i=0;i<80&&!verificationFound;i++){
      verificationFound=vscode.languages.getDiagnostics(uri).some(d=>d.source==='YepBD'&&d.message.includes('top.x: Undriven'));
      if(!verificationFound)await new Promise(resolve=>setTimeout(resolve,100));
    }
    assert.ok(verificationFound,'Structural verification reaches the Problems API');

    const beforeReveal=diagramTabs().length;
    const textView=await vscode.window.showTextDocument(doc,{viewColumn:sourceEditor.viewColumn,preserveFocus:false});
    textView.selection=new vscode.Selection(atInstance,atInstance);
    await vscode.commands.executeCommand('yepbd.reveal');
    assert.equal(diagramTabs().length,beforeReveal,'Reveal reuses the already open diagram');
    assert.equal(vscode.window.activeTextEditor?.document.uri.toString(),uri.toString(),'Reveal preserves text editor focus');
    await vscode.commands.executeCommand('yepbd.fit');
    await vscode.commands.executeCommand('yepbd.refresh');
    assert.equal(doc.getText(),text);
    assert.equal(await fs.readFile(filename,'utf8'),text);
    assert.equal(doc.isDirty,false);
    const layout = path.join(dir,'tmp','yepbd','design.yepbd');
    await assert.rejects(fs.stat(layout));
    // Verify that the host analyzes unsaved changes rather than the file on disk.
    const changed = text.replace('c u(a)', 'missing u(a)');
    const edit = new vscode.WorkspaceEdit();
    edit.replace(uri, new vscode.Range(doc.positionAt(0), doc.positionAt(doc.getText().length)), changed);
    assert.equal(await vscode.workspace.applyEdit(edit), true);
    let found = false;
    for (let i=0; i<80 && !found; i++) {
      found = vscode.languages.getDiagnostics(uri).some(d=>d.source==='YepBD' && d.message.includes('Unresolved or ambiguous module missing'));
      if(!found) await new Promise(resolve=>setTimeout(resolve,100));
    }
    assert.ok(found, 'Unsaved source update reaches the analyzer and Problems API');
    assert.equal(await fs.readFile(filename,'utf8'),text);
    const restore = new vscode.WorkspaceEdit();
    restore.replace(uri, new vscode.Range(doc.positionAt(0),doc.positionAt(doc.getText().length)), text);
    assert.equal(await vscode.workspace.applyEdit(restore),true);
    await doc.save();
    for(let i=0;i<80&&vscode.languages.getDiagnostics(uri).some(d=>d.source==='YepBD'&&d.message.includes('Unresolved or ambiguous module missing'));i++)await new Promise(resolve=>setTimeout(resolve,100));
    await vscode.commands.executeCommand('yepbd.reset');
    await vscode.commands.executeCommand('yepbd.fit');
    await new Promise(resolve=>setTimeout(resolve,500));
    await vscode.window.tabGroups.close(tab);
    assert.equal(await fs.readFile(filename,'utf8'),text);
    assert.deepEqual(await fs.readdir(dir),['design.sv']);
    // Reopen the same source, not a generated layout file.
    await vscode.commands.executeCommand('yepbd.open',uri);
    let reopened;
    for(let i=0;i<50&&!reopened;i++){
      reopened=vscode.window.tabGroups.all.flatMap(g=>g.tabs).find(t=>t.input instanceof vscode.TabInputCustom&&t.input.viewType==='yepbd.blockDesign'&&t.input.uri.toString()===uri.toString());
      if(!reopened)await new Promise(resolve=>setTimeout(resolve,100));
    }
    assert.ok(reopened);await vscode.window.tabGroups.close(reopened);
    assert.deepEqual(await fs.readdir(dir),['design.sv']);
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
};
