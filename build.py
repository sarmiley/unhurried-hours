from pathlib import Path
import hashlib,json
root=Path(__file__).parent
kit=root/'skills/better-design/assets/motion'
styles=(kit/'interaction-kit.css').read_text('utf8')+'\n'+(root/'app.css').read_text('utf8')+'\n'+(root/'large-library.css').read_text('utf8')+'\n'+(root/'novel.css').read_text('utf8')+'\n'+(root/'quickpaths.css').read_text('utf8')+'\n'+(root/'shelf-view.css').read_text('utf8')+'\n'+(root/'flow.css').read_text('utf8')
scripts=(kit/'interaction-kit.js').read_text('utf8')+'\n'+(root/'library.js').read_text('utf8')+'\n'+(root/'favorites.js').read_text('utf8')+'\n'+(root/'bookshelf.js').read_text('utf8')+'\n'+(root/'file-actions.js').read_text('utf8')+'\n'+(root/'collections-ui.js').read_text('utf8')+'\n'+(root/'shelf-view.js').read_text('utf8')+'\n'+(root/'app.js').read_text('utf8')+'\n'+(root/'novel.js').read_text('utf8')+'\n'+(root/'quickpaths.js').read_text('utf8')+'\n'+(root/'flow.js').read_text('utf8')
shell=(root/'shell.html').read_text('utf8')
output=shell.replace('<!--STYLES-->','<style>'+styles+'</style>').replace('<!--SCRIPTS-->','<script>'+scripts+'</script>')
license_text=(root/'better-design.LICENSE.txt').read_text('utf8')
output=output.replace('<head>','<head><!-- better-design interaction kit: https://github.com/Moddingflow/better-design\n'+license_text.replace('--','—')+'\n-->')
(root/'index.html').write_text(output,'utf8')
print(json.dumps({'bytes':len(output.encode('utf8')),'sha256':hashlib.sha256(output.encode('utf8')).hexdigest()}))
