// Gửi bằng chứng của phiếu lên hợp đồng Hardhat qua ví do người dùng chọn.
// Không chứa khóa riêng. Module nhận các phụ thuộc để có thể kiểm thử độc lập.
(function(root){
  const abi=[
    'function record(bytes32 ticket,bytes32 asset,bytes32 digest)',
    'function proofs(bytes32 ticket) view returns (bytes32 asset,bytes32 digest,address author,uint64 recorded)',
    'event Recorded(bytes32 indexed ticket,bytes32 indexed asset,bytes32 indexed digest,address author)'
  ];
  const zero='0x0000000000000000000000000000000000000000';
  function fail(message,code){const error=new Error(message);if(code)error.code=code;throw error;}
  function create({request,tools,config,account,pollMs=1200,attempts=75}){
    if(!config||config.chainId!==31337||!/^0x[0-9a-f]{40}$/i.test(config.address||''))
      fail('Chưa có hợp đồng Hardhat. Hãy khởi động mạng và chạy npm run deploy.');
    if(!account)fail('Hãy kết nối MetaMask trước khi ghi phiếu.');
    const address=tools.getAddress(config.address), signer=tools.getAddress(account), iface=new tools.Interface(abi);
    const rpc=(method,params=[])=>request(method,params);
    async function verifyNetwork(){
      const chain=await rpc('eth_chainId');
      if(BigInt(chain)!==31337n)fail('Hãy chọn mạng Hardhat Localhost (chain ID 31337) trong MetaMask.');
      const accounts=await rpc('eth_accounts');
      if(!accounts.some(x=>tools.getAddress(x)===signer))fail('Tài khoản MetaMask đã đổi. Hãy kết nối lại đúng tài khoản.');
      const code=await rpc('eth_getCode',[address,'latest']);
      if(!code||/^0x0*$/i.test(code))fail('Không tìm thấy hợp đồng tại địa chỉ đã triển khai. Hãy chạy lại npm run deploy và tải lại trang.');
    }
    async function proof(ticket){
      const data=iface.encodeFunctionData('proofs',[ticket]);
      const raw=await rpc('eth_call',[{to:address,data},'latest']);
      const result=iface.decodeFunctionResult('proofs',raw);
      return {asset:result.asset,digest:result.digest,author:result.author,recorded:Number(result.recorded)};
    }
    async function matching(p){
      const found=await proof(p.ticketKey);
      if(found.author.toLowerCase()===zero)return null;
      if(found.asset.toLowerCase()!==p.assetKey.toLowerCase()||found.digest.toLowerCase()!==p.digest.toLowerCase()||tools.getAddress(found.author)!==signer)
        fail('Mã phiếu đã tồn tại trên hợp đồng với nội dung hoặc tài khoản khác.');
      return found;
    }
    async function eventHash(p){
      const topic=iface.getEvent('Recorded').topicHash;
      const logs=await rpc('eth_getLogs',[{address,fromBlock:'0x0',toBlock:'latest',topics:[topic,p.ticketKey]}]);
      const match=logs.find(log=>!log.removed&&log.topics?.[2]?.toLowerCase()===p.assetKey.toLowerCase()&&log.topics?.[3]?.toLowerCase()===p.digest.toLowerCase());
      return match?.transactionHash||null;
    }
    async function wait(hash){
      for(let n=0;n<attempts;n++){
        await verifyNetwork();
        const receipt=await rpc('eth_getTransactionReceipt',[hash]);
        if(receipt){
          if(BigInt(receipt.status)!==1n)fail('Giao dịch đã thất bại trên Hardhat. Phiếu chưa được lưu.','TX_FAILED');
          return receipt;
        }
        await new Promise(resolve=>setTimeout(resolve,pollMs));
      }
      fail('Giao dịch vẫn đang chờ. Dùng nút khôi phục để kiểm tra lại.','PENDING');
    }
    async function record(p,onHash){
      await verifyNetwork();
      let found=await matching(p),hash=p.txHash||null;
      if(!found&&hash){ await wait(hash); found=await matching(p); }
      if(!found){
        try {
          hash=await rpc('eth_sendTransaction',[{from:signer,to:address,value:'0x0',data:iface.encodeFunctionData('record',[p.ticketKey,p.assetKey,p.digest])}]);
        } catch(e){
          if(e?.code===4001)fail('Bạn đã từ chối giao dịch. Phiếu chưa được lưu.','REJECTED');
          if(/nonce\s+too\s+(high|low)|nonce has already been used/i.test(String(e?.message||''))){
            let expected='';
            try{expected=BigInt(await rpc('eth_getTransactionCount',[signer,'pending'])).toString();}catch{}
            fail('Số thứ tự giao dịch (nonce) trong MetaMask không khớp với mạng Hardhat hiện tại.'+
              (expected?' Mạng đang chờ nonce '+expected+'.':'')+
              ' Kiểm tra giao dịch trong ví, rồi khôi phục phiếu và kiểm tra nonce trước khi xác nhận.','NONCE_MISMATCH');
          }
          throw e;
        }
        if(!/^0x[0-9a-f]{64}$/i.test(hash||''))fail('Ví chưa trả về mã giao dịch. Hãy kiểm tra giao dịch đang chờ.','PENDING');
        onHash(hash);
        await wait(hash);
        found=await matching(p);
      }
      if(!found)fail('Không đọc được bằng chứng sau giao dịch. Hãy khôi phục yêu cầu.','PENDING');
      hash=hash||await eventHash(p);
      if(!hash)fail('Chưa tìm thấy mã giao dịch. Hãy khôi phục yêu cầu.','PENDING');
      return {network:'Hardhat Localhost',chainId:31337,contract:address,author:signer,txHash:hash,digest:p.digest,recorded:found.recorded};
    }
    return {verifyNetwork,proof,record};
  }
  root.BaoTriChain={create};
})(typeof window==='undefined'?globalThis:window);
