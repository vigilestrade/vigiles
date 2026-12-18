// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;
contract MockToken { event Transfer(address indexed from,address indexed to,uint256 value); string public symbol; uint8 public decimals; mapping(address=>uint256) public balanceOf; mapping(address=>mapping(address=>uint256)) public allowance; bool public oraclePaused;
 constructor(string memory s,uint8 d){symbol=s;decimals=d;} function mint(address a,uint256 v) external {balanceOf[a]+=v;} function setPaused(bool p) external {oraclePaused=p;} mapping(address=>bool) public frozen; function freeze(address a,bool f) external {frozen[a]=f;}
 function approve(address s,uint256 v) external returns(bool){allowance[msg.sender][s]=v;return true;}
 function transfer(address t,uint256 v) external returns(bool){require(!frozen[t],"frozen");balanceOf[msg.sender]-=v;balanceOf[t]+=v;emit Transfer(msg.sender,t,v);return true;}
 function transferFrom(address f,address t,uint256 v) external returns(bool){allowance[f][msg.sender]-=v;balanceOf[f]-=v;balanceOf[t]+=v;emit Transfer(f,t,v);return true;} }
contract MockFeed { uint8 public constant decimals=8; struct R{int256 a;uint256 t;} R[] public r; uint80 P=uint80(1)<<64; function phase(uint80 p) external {P=p<<64;}
 constructor(){r.push(R(0,0));} function push(int256 a,uint256 t) external {r.push(R(a,t));}
 function latestRoundData() external view returns(uint80,int256,uint256,uint256,uint80){uint80 i=uint80(r.length-1);return(P+i,r[i].a,r[i].t,r[i].t,P+i);}
 function getRoundData(uint80 x) external view returns(uint80,int256,uint256,uint256,uint80){uint256 i=x-P;require(i<r.length,"No data");return(x,r[i].a,r[i].t,r[i].t,x);} }
contract MockPons { struct L{address token;address curve;address deployer;address creatorFeeRecipient;address pairToken;uint256 graduationThreshold;uint24 poolFee;int24 tickSpacing;uint16 creatorTaxBps;bool buybackEnabled;uint8 phase;uint256 sweptQuote;uint256 sweptTokens;uint256 sweptAt;bool exists;}
 mapping(address=>L) m; function set(address t,address rec,address pair) external {L storage l=m[t];l.token=t;l.deployer=rec;l.creatorFeeRecipient=rec;l.pairToken=pair;l.tickSpacing=200;l.exists=true;}
 function buyback(address t,bool b) external {m[t].buybackEnabled=b;} function getLaunchedToken(address t) external view returns(L memory){return m[t];} function hookOf(address) external pure returns(address){return address(0xBEEF);} }
interface IUnlock { function unlockCallback(bytes calldata) external returns (bytes memory); }
contract MockManager { struct K{address currency0;address currency1;uint24 fee;int24 tickSpacing;address hooks;} struct P{bool zeroForOne;int256 amountSpecified;uint160 l;} mapping(address=>int256) d; address[] seen; uint256 base; address cur;
 function unlock(bytes calldata x) external returns(bytes memory r){r=IUnlock(msg.sender).unlockCallback(x);for(uint i;i<seen.length;i++)require(d[seen[i]]==0,"unpaid");delete seen;}
 function extsload(bytes32) external pure returns(bytes32){return bytes32(uint256(3054103866519022297645056));}
 function swap(K memory k,P memory p,bytes calldata) external returns(int256){uint256 a=uint256(-p.amountSpecified);uint256 o;if(k.hooks==address(0)){require(!p.zeroForOne&&k.currency0==address(0)&&k.fee==100&&k.tickSpacing==1,"pool");o=a*1e12/1486;}else{uint256 u=a*1486/1e12;o=u*1e16*1e4/(1e4+u/1e6);}
  (address i,address q)=p.zeroForOne?(k.currency0,k.currency1):(k.currency1,k.currency0);d[i]-=int256(a);d[q]+=int256(o);seen.push(i);seen.push(q);(int256 h,int256 l)=p.zeroForOne?(-int256(a),int256(o)):(int256(o),-int256(a));return (h<<128)|int256(uint256(uint128(int128(l))));}
 function sync(address t) external {cur=t;base=MockToken(t).balanceOf(address(this));}
 function settle() external payable returns(uint256 v){if(msg.value>0){require(cur==address(0),"synced");d[address(0)]+=int256(msg.value);return msg.value;}v=MockToken(cur).balanceOf(address(this))-base;d[cur]+=int256(v);cur=address(0);}
 function take(address t,address to,uint256 v) external {require(d[t]>=int256(v),"take");d[t]-=int256(v);MockToken(t).transfer(to,v);} }
