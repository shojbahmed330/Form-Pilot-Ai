// FormPilot AI — Azure infrastructure reference template.
// Status: PREPARED ONLY. Not compiled/deployed; do not run without explicit
// owner approval for subscription, region, budget, and resource names.
// Deploy with: az deployment group create -g <rg> -f deploy/azure/main.bicep ...
// This template does not create Vercel resources or modify Supabase.

@description('Azure region for all resources (e.g. eastus2, westeurope).')
param location string = resourceGroup().location

@description('Short globally unique suffix for resource names.')
@minLength(3)
@maxLength(10)
param nameSuffix string

@description('Container image tags/digests to deploy.')
param apiImage string = 'formpilot-api:latest'
param browserWorkerImage string = 'formpilot-browser-worker:latest'
param aiWorkerImage string = 'formpilot-ai-worker:latest'

@description('Supabase project URL (non-secret).')
param supabaseUrl string

@description('Public application origin for QR links and metadata.')
param appBaseUrl string

@description('Existing or new Key Vault secret names (values are added separately).')
param workerApiTokenSecretName string = 'worker-api-token'
param openRouterKeySecretName string = 'openrouter-api-key'
param supabaseServiceRoleSecretName string = 'supabase-service-role-key'
param workerJobTokenPrivateKeySecretName string = 'worker-job-token-private-key'

var prefix = 'formpilot-${nameSuffix}'
var apiName = '${prefix}-api'
var browserName = '${prefix}-browser'
var aiName = '${prefix}-ai'

resource logAnalytics 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: '${prefix}-logs'
  location: location
  properties: {
    sku: {
      name: 'PerGB2018'
    }
    retentionInDays: 30
  }
}

resource appInsights 'Microsoft.Insights/components@2020-02-02' = {
  name: '${prefix}-insights'
  location: location
  kind: 'web'
  properties: {
    Application_Type: 'web'
    WorkspaceResourceId: logAnalytics.id
  }
}

resource acr 'Microsoft.ContainerRegistry/registries@2023-07-01' = {
  name: replace('${prefix}acr', '-', '')
  location: location
  sku: {
    name: 'Basic'
  }
  properties: {
    adminUserEnabled: false
  }
}

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: replace('${prefix}storage', '-', '')
  location: location
  sku: {
    name: 'Standard_LRS'
  }
  kind: 'StorageV2'
  properties: {
    allowBlobPublicAccess: false
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
  }
}

resource blobServices 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: storage
  name: 'default'
}

resource quarantineContainer 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobServices
  name: 'customer-document-quarantine'
  properties: {
    publicAccess: 'None'
  }
}

resource cleanContainer 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobServices
  name: 'customer-document-clean'
  properties: {
    publicAccess: 'None'
  }
}

resource serviceBus 'Microsoft.ServiceBus/namespaces@2024-01-01' = {
  name: '${prefix}-sb'
  location: location
  sku: {
    name: 'Standard'
    tier: 'Standard'
  }
}

resource jobQueue 'Microsoft.ServiceBus/namespaces/queues@2024-01-01' = {
  parent: serviceBus
  name: 'formpilot-automation-jobs'
  properties: {
    maxDeliveryCount: 10
    deadLetteringOnMessageExpiration: true
    lockDuration: 'PT2M'
    maxSizeInMegabytes: 1024
  }
}

resource keyVault 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: '${prefix}-kv'
  location: location
  properties: {
    tenantId: subscription().tenantId
    sku: {
      family: 'A'
      name: 'standard'
    }
    enableRbacAuthorization: true
    enableSoftDelete: true
    enablePurgeProtection: true
    publicNetworkAccess: 'Disabled'
  }
}

resource containerEnv 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: '${prefix}-env'
  location: location
  properties: {
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: {
        customerId: logAnalytics.properties.customerId
        sharedKey: logAnalytics.listKeys().primarySharedKey
      }
    }
    zoneRedundant: false
    // Network isolation (VNet/subnet/private endpoints) must be added after
    // networking and data-residency approval; do not deploy publicly by default.
  }
}

resource apiApp 'Microsoft.App/containerApps@2024-03-01' = {
  name: apiName
  location: location
  identity: {
    type: 'SystemAssigned'
  }
  properties: {
    managedEnvironmentId: containerEnv.id
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: true
        targetPort: 3000
        transport: 'auto'
        allowInsecure: false
        traffic: [
          {
            latestRevision: true
            weight: 100
          }
        ]
      }
      secrets: [
        {
          name: 'supabase-service-role-key'
          // Populate from Key Vault reference after granting the app identity
          // Key Vault Secrets User; do not commit a secret value.
          value: '<set-from-key-vault-or-managed-identity>'
        }
        {
          name: 'openrouter-api-key'
          value: '<set-from-key-vault-or-managed-identity>'
        }
        {
          name: 'worker-api-token'
          value: '<set-from-key-vault-or-managed-identity>'
        }
        {
          name: 'worker-job-token-private-key'
          value: '<set-from-key-vault-or-managed-identity>'
        }
      ]
    }
    template: {
      containers: [
        {
          name: 'api'
          image: apiImage
          resources: {
            cpu: json('0.5')
            memory: '1Gi'
          }
          env: [
            { name: 'NODE_ENV', value: 'production' }
            { name: 'HOST', value: '0.0.0.0' }
            { name: 'PORT', value: '3000' }
            { name: 'LOG_LEVEL', value: 'info' }
            { name: 'SUPABASE_URL', value: supabaseUrl }
            { name: 'DOCUMENT_REQUEST_QR_BASE_URL', value: appBaseUrl }
            { name: 'SUPABASE_SERVICE_ROLE_KEY', secretRef: 'supabase-service-role-key' }
            { name: 'AI_PROVIDER_ENABLED', value: 'true' }
            { name: 'AI_PROVIDER_BASE_URL', value: 'https://openrouter.ai/api/v1' }
            { name: 'AI_PROVIDER_MODEL', value: 'deepseek/deepseek-v4.1-flash-1214' }
            { name: 'AI_PROVIDER_API_KEY', secretRef: 'openrouter-api-key' }
            { name: 'WORKER_API_TOKEN', secretRef: 'worker-api-token' }
            { name: 'WORKER_JOB_TOKEN_PRIVATE_KEY', secretRef: 'worker-job-token-private-key' }
            { name: 'WORKER_JOB_TOKEN_KID', value: 'formpilot-worker-v1' }
            { name: 'EMAIL_PROVIDER', value: 'disabled' }
          ]
          probes: [
            {
              type: 'liveness'
              httpGet: {
                path: '/health'
                port: 3000
              }
            }
            {
              type: 'readiness'
              httpGet: {
                path: '/ready'
                port: 3000
              }
            }
          ]
        }
      ]
      scale: {
        minReplicas: 1
        maxReplicas: 3
      }
    }
  }
}

resource browserWorkerApp 'Microsoft.App/containerApps@2024-03-01' = {
  name: browserName
  location: location
  identity: {
    type: 'SystemAssigned'
  }
  properties: {
    managedEnvironmentId: containerEnv.id
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: false
        targetPort: 3002
        allowInsecure: false
      }
    }
    template: {
      containers: [
        {
          name: 'browser-worker'
          image: browserWorkerImage
          resources: {
            cpu: json('1.0')
            memory: '2Gi'
          }
          env: [
            { name: 'NODE_ENV', value: 'production' }
            { name: 'WORKER_POOL', value: 'browser' }
            { name: 'WORKER_HEALTH_HOST', value: '0.0.0.0' }
            { name: 'WORKER_HEALTH_PORT', value: '3002' }
            { name: 'WORKER_CONCURRENCY', value: '1' }
            { name: 'BROWSER_RUNTIME_ENABLED', value: 'true' }
            { name: 'BROWSER_HEADLESS', value: 'true' }
            { name: 'LOG_LEVEL', value: 'info' }
          ]
          probes: [
            {
              type: 'liveness'
              httpGet: {
                path: '/health'
                port: 3002
              }
            }
            {
              type: 'readiness'
              httpGet: {
                path: '/ready'
                port: 3002
              }
            }
          ]
        }
      ]
      scale: {
        minReplicas: 0
        maxReplicas: 2
      }
    }
  }
}

resource aiWorkerApp 'Microsoft.App/containerApps@2024-03-01' = {
  name: aiName
  location: location
  identity: {
    type: 'SystemAssigned'
  }
  properties: {
    managedEnvironmentId: containerEnv.id
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: false
        targetPort: 3001
        allowInsecure: false
      }
    }
    template: {
      containers: [
        {
          name: 'ai-worker'
          image: aiWorkerImage
          resources: {
            cpu: json('0.5')
            memory: '1Gi'
          }
          env: [
            { name: 'NODE_ENV', value: 'production' }
            { name: 'WORKER_POOL', value: 'ai' }
            { name: 'WORKER_HEALTH_HOST', value: '0.0.0.0' }
            { name: 'WORKER_HEALTH_PORT', value: '3001' }
            { name: 'WORKER_CONCURRENCY', value: '1' }
            { name: 'LOG_LEVEL', value: 'info' }
          ]
          probes: [
            {
              type: 'liveness'
              httpGet: {
                path: '/health'
                port: 3001
              }
            }
            {
              type: 'readiness'
              httpGet: {
                path: '/ready'
                port: 3001
              }
            }
          ]
        }
      ]
      scale: {
        minReplicas: 0
        maxReplicas: 2
      }
    }
  }
}

output apiFqdn string = apiApp.properties.configuration.ingress.fqdn
output keyVaultName string = keyVault.name
output storageAccountName string = storage.name
output serviceBusNamespace string = serviceBus.name
output acrLoginServer string = acr.properties.loginServer
output applicationInsightsConnectionString string = appInsights.properties.ConnectionString
