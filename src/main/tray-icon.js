'use strict';

const logo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAMAAABEpIrGAAAACVBMVEUAAAAQFyR58sCb64rwAAAAAXRSTlMAQObYZgAAAGNJREFUeJzN0zESgDAIRFHw/od21JjAskCRGcdt/ytSBJFrSifveF4k74+o+i06UHfVAQ6yr4Gd6wT4HgH0ALAjCB1A7B6Q7gDrFtBuAO8LJH2CrP/1P8Aj9++iP73+eOvzPwHY5wTFRnRE5gAAAABJRU5ErkJggg==';

function createTrayIcon(nativeImage) {
  return nativeImage.createFromDataURL(logo).resize({ width: 16, height: 16 });
}

module.exports = { createTrayIcon };
