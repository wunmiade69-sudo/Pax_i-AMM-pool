import solc from 'solc'
import {readFileSync,writeFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'

export function compile() {
  const input = {
    language:'Solidity',sources:{'Goke.sol':{content:readFileSync('contracts/Goke.sol','utf8')}},
    settings:{evmVersion:'paris',optimizer:{enabled:true,runs:200},outputSelection:{'*':{'*':['abi','evm.bytecode.object','storageLayout']}}}
  }
  const output = JSON.parse(solc.compile(JSON.stringify(input),{import:file=>({contents:readFileSync(`node_modules/${file}`,'utf8')})}))
  if (output.errors?.some(e=>e.severity==='error')) throw Error(output.errors.map(e=>e.formattedMessage).join('\n'))
  return output.contracts['Goke.sol']
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) writeFileSync('contracts.json',JSON.stringify(compile()))
