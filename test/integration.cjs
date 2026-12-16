// Run inside a local VS Code Extension Development Host, not with node --test.
const assert = require('node:assert/strict');
const vscode = require('vscode');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
exports.run = async function run() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yepbd-test-'));
  const filename = path.join(dir, 'design.sv');
  const text = 'module c(input logic a); endmodule\nmodule top(input logic a); c u(a); endmodule\n';
  await fs.writeFile(filename, text);
  try {
    const uri = vscode.Uri.file(filename);
    const doc = await vscode.workspace.openTextDocument(uri);
    await vscode.window.showTextDocument(doc);
    await vscode.commands.executeCommand('yepbd.open', uri);
    let tab;
    for (let i=0; i<50 && !tab; i++) {
      tab = vscode.window.tabGroups.all.flatMap(g=>g.tabs).find(t=>t.input instanceof vscode.TabInputCustom && t.input.viewType==='yepbd.blockDesign' && t.input.uri.toString()===uri.toString());
      if(!tab) await new Promise(resolve=>setTimeout(resolve,100));
    }
    assert.ok(tab, 'YepBD opens as an optional custom editor');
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
    // Save the visual document through the live webview, then reopen its .yepbd file.
    let saved;
    for (let i=0; i<80 && !saved; i++) {
      await vscode.commands.executeCommand('yepbd.save');
      await new Promise(resolve=>setTimeout(resolve,150));
      try { saved=JSON.parse(await fs.readFile(layout,'utf8')); } catch {}
    }
    assert.equal(saved?.version,1,'Visual metadata saved at the project-relative path');
    assert.equal(await fs.readFile(filename,'utf8'),text);
    await vscode.window.tabGroups.close(tab);
    const layoutUri=vscode.Uri.file(layout);
    await vscode.commands.executeCommand('vscode.openWith',layoutUri,'yepbd.layout');
    let layoutTab;
    for(let i=0;i<50&&!layoutTab;i++){
      layoutTab=vscode.window.tabGroups.all.flatMap(g=>g.tabs).find(t=>t.input instanceof vscode.TabInputCustom&&t.input.viewType==='yepbd.layout'&&t.input.uri.toString()===layoutUri.toString());
      if(!layoutTab)await new Promise(resolve=>setTimeout(resolve,100));
    }
    assert.ok(layoutTab,'A .yepbd file opens directly as Block Design');
    await vscode.window.tabGroups.close(layoutTab);
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
};
