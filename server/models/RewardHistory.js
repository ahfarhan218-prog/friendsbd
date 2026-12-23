const mongoose=require('mongoose');
const s=new mongoose.Schema({
 userId:{type:String,required:true,index:true},
 currency:{type:String,required:true,index:true},
 amount:{type:Number,required:true},
 sourceType:{type:String,required:true,index:true},
 sourceLabel:String, reason:String, actorName:String,
 balanceAfter:Number, referenceId:String,
 idempotencyKey:{type:String,required:true,unique:true},
 createdAt:{type:Number,default:()=>Date.now(),index:true},
});
s.index({userId:1,createdAt:-1});
module.exports=mongoose.model('RewardHistory',s);
