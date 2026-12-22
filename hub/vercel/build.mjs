import {mkdirSync,copyFileSync} from 'node:fs'
mkdirSync('dist',{recursive:true})
for(const name of ['index.html','app.js','operations.js','organization.js','decision.js','agenda.js','goals.js','assignments.js','account.js','memory.js','forms.js','model-settings.js','travel.js','style.css'])
  copyFileSync('hub/public/'+name,'dist/'+name)
copyFileSync('node_modules/lucide/dist/umd/lucide.min.js','dist/icons.js')
copyFileSync('node_modules/@zxing/browser/umd/zxing-browser.min.js','dist/scan.js')
