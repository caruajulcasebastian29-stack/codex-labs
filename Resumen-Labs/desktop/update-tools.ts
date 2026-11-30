// Installed outside app/, so the verification code stays available while app/
// is replaced. Only a signed, inventoried application package can be staged.
import {verifyAndExtractUpdate} from '../server/src/update-package';

const args=process.argv.slice(2);
try {
  if(args.length!==7||args[0]!=='stage'||args[1]!=='--package'||args[3]!=='--envelope'||args[5]!=='--destination')throw Error('La solicitud de actualización no tiene argumentos válidos.');
  const result=await verifyAndExtractUpdate(args[2],args[4],args[6]);
  console.log(JSON.stringify(result));
} catch(error) {
  console.error(error instanceof Error?error.message:'No se pudo verificar la actualización.');
  process.exitCode=1;
}
