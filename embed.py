from pathlib import Path
with open('assets.h','w',encoding='utf8') as out:
 for f in ['index.html','editor.mjs','request.mjs','workspace.mjs']:
  out.write('if(path=="/'+('' if f=='index.html' else f)+'")return reply(200,"'+('text/html' if f=='index.html' else 'text/javascript')+'",R"ASSET('+Path(f).read_text()+')ASSET");\n')
