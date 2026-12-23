export function exportCsv(filename:string, headers:string[], rows:(string|number)[][]){
 const escape=(value:string|number)=>`"${String(value).replaceAll('"','""')}"`
 const csv=[headers.map(escape).join(','),...rows.map(row=>row.map(escape).join(','))].join('\n')
 const blob=new Blob([csv],{type:'text/csv;charset=utf-8'})
 const url=URL.createObjectURL(blob)
 const link=document.createElement('a')
 link.href=url
 link.download=filename.endsWith('.csv')?filename:`${filename}.csv`
 document.body.appendChild(link)
 link.click()
 link.remove()
 URL.revokeObjectURL(url)
}
