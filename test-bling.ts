import https from 'https';

function checkUrl(urlStr: string) {
  return new Promise((resolve) => {
    https.get(urlStr, (res) => {
      resolve(`${urlStr} -> ${res.statusCode}`);
    }).on('error', (err) => resolve(`${urlStr} -> Error: ${err.message}`));
  });
}

async function run() {
  console.log(await checkUrl('https://api.bling.com.br/Api/v3/oauth/token'));
  console.log(await checkUrl('https://api.bling.com.br/v3/oauth/token'));
  console.log(await checkUrl('https://www.bling.com.br/Api/v3/oauth/token'));
}

run();
