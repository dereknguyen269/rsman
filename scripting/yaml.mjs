import {parseDocument} from 'yaml'
export function parseYaml(text){
  const doc=parseDocument(text,{schema:'core',strict:true,uniqueKeys:true})
  if(doc.errors.length)throw Error(doc.errors[0].message)
  return doc.toJS({maxAliasCount:0})
}
