'use strict';
const {simulate}=require('../utils/games/tico-creatures/balanceamento');
if(require.main===module)console.log(JSON.stringify(simulate(),null,2));