// Scripts run by powershell.exe cannot be read from inside app.asar.
function unpacked(p) {
  return p.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
}
module.exports = { unpacked };
