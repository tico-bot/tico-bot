'use strict';

/**
 * Reconcilia processos secundários com assinaturas ativas e números dedicados
 * efetivamente cadastrados. Assinaturas sem número permanecem aguardando e
 * não iniciam um subprocesso.
 */
function createCommunityInstanceSynchronizer({
  getSubscriptionModel,
  resolveLean,
  isSubscriptionActive,
  instanceManager,
  now = () => new Date(),
} = {}) {
  if (typeof getSubscriptionModel !== 'function' ||
      typeof resolveLean !== 'function' ||
      typeof isSubscriptionActive !== 'function') {
    throw new TypeError('Informe as funções de consulta e validação das assinaturas.');
  }
  if (!instanceManager ||
      typeof instanceManager.start !== 'function' ||
      typeof instanceManager.stop !== 'function' ||
      typeof instanceManager.list !== 'function') {
    throw new TypeError('Informe um gerenciador de instâncias válido.');
  }

  async function synchronizeActiveCommunities() {
    const Model = await getSubscriptionModel();
    const currentTime = now();
    const query = Model.find({
      status: 'active',
      expiresAt: { $gt: currentTime },
    });
    const subscriptions = await resolveLean(
      query && typeof query.select === 'function'
        ? query.select('communityId instanceId status expiresAt dedicatedNumber')
        : query
    );

    const allActiveSubscriptions = (Array.isArray(subscriptions) ? subscriptions : [])
      .filter(subscription => isSubscriptionActive(subscription, currentTime));
    const activeSubscriptions = allActiveSubscriptions.filter(subscription =>
      typeof subscription.dedicatedNumber === 'string' &&
      /^\+?[0-9]{8,15}$/.test(subscription.dedicatedNumber.trim())
    );
    const activeInstanceIds = new Set(activeSubscriptions.map(item => item.instanceId));

    const stopped = [];
    for (const running of instanceManager.list()) {
      if (!activeInstanceIds.has(running.instanceId)) {
        stopped.push(instanceManager.stop(running.instanceId));
      }
    }

    const started = [];
    for (const subscription of activeSubscriptions) {
      started.push({
        communityId: subscription.communityId,
        ...instanceManager.start(subscription.instanceId),
      });
    }

    return {
      checkedAt: currentTime,
      activeSubscriptions: activeSubscriptions.length,
      waitingForDedicatedNumber: allActiveSubscriptions.length - activeSubscriptions.length,
      started,
      stopped,
    };
  }

  return { synchronizeActiveCommunities };
}

module.exports = { createCommunityInstanceSynchronizer };
