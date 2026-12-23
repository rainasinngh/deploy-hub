import groovy.json.JsonOutput
import groovy.json.JsonSlurperClassic

// Resolve the Jenkins credential used to authenticate status callbacks to DeployHub.
def callbackCredentialId() { env.DEPLOYHUB_CALLBACK_CREDENTIAL_ID ?: 'deployhub-callback-token' }
// Configure how long setup waits for a target Jenkins agent to come online.
def agentWaitMinutes() { (env.DEPLOYHUB_AGENT_WAIT_MINUTES ?: '30') as Integer }

// Convert a project or environment name into a safe, consistent identifier.
def slug(String value) {
    value.toLowerCase().trim().replaceAll(/[^a-z0-9]+/, '-').replaceAll(/^-+|-+$/, '').replaceAll(/-{2,}/, '-')
}

// Send an onboarding step update to DeployHub and remember the active step.
def reportStep(String requestId, String step, String status, String message = '') {
    if (status == 'running') env.DEPLOYHUB_ACTIVE_STEP = step
    if (!params.DEPLOYHUB_BASE_URL?.trim()) return
    def body = JsonOutput.toJson([step: step, status: status, message: message.take(500), buildUrl: env.BUILD_URL])
    def callbackUrl = "${params.DEPLOYHUB_BASE_URL.replaceAll('/+$', '')}/api/onboard/${requestId}/events"
    withCredentials([string(credentialsId: callbackCredentialId(), variable: 'DEPLOYHUB_CALLBACK_SECRET')]) {
        withEnv(["DEPLOYHUB_CALLBACK_URL=${callbackUrl}", "DEPLOYHUB_CALLBACK_JSON=${body}"]) {
            sh '''
                set +x
                curl --fail --silent --show-error --max-time 15 \\
                  --request POST \\
                  --header 'Content-Type: application/json' \\
                  --header "X-DeployHub-Callback-Token: $DEPLOYHUB_CALLBACK_SECRET" \\
                  --data "$DEPLOYHUB_CALLBACK_JSON" \\
                  "$DEPLOYHUB_CALLBACK_URL" >/dev/null
            '''
        }
    }
    if (status in ['done', 'failed']) env.DEPLOYHUB_ACTIVE_STEP = ''
}

// Wait for the VM agent on this single Jenkins controller to run a no-op.
def waitForAgent(String agentLabel) {
    timeout(time: agentWaitMinutes(), unit: 'MINUTES') {
        node(agentLabel) {
            echo "Jenkins agent '${agentLabel}' is online."
        }
    }
}

// Start an application environment pipeline on this single Jenkins controller.
def triggerAndWait(String folderName, String jobName) {
    build job: "${folderName}/${jobName}", wait: true, propagate: true
}

// Run the requested Ansible playbook against one VM using temporary inventory and vars.
def runAnsible(Map target, Map inputVars, String playbook) {
    def credential = target.agentLabel?.toString()?.trim()
    if (!credential) error("No Jenkins SSH credential id/agent label was supplied for VM '${target.vmId}'.")

    def envKey = target.name.toString().toLowerCase().replace('-', '_')
    def stem = "deployhub-${target.vmId}-${envKey}"
    def inventoryFile = "ops/ansible/.runtime/${stem}-inventory.json"
    def varsFile = "ops/ansible/.runtime/${stem}-vars.json"
    def targetHost = target.host?.toString()
    if (!targetHost) error("No host address was supplied for ${target.name} (${target.vmId}).")

    def bindings = [sshUserPrivateKey(
        credentialsId: credential,
        keyFileVariable: 'DEPLOYHUB_SSH_KEY',
        usernameVariable: 'DEPLOYHUB_SSH_USER'
    )]
    if (target.appEnvCredentialId) bindings << file(credentialsId: target.appEnvCredentialId, variable: 'DEPLOYHUB_APP_ENV_FILE')
    if (target.dockerEnvCredentialId) bindings << file(credentialsId: target.dockerEnvCredentialId, variable: 'DEPLOYHUB_DOCKER_ENV_FILE')

    withCredentials(bindings) {
        def inventory = [all: [hosts: [deployhub_target: [
            ansible_host: targetHost,
            ansible_user: env.DEPLOYHUB_SSH_USER,
            ansible_ssh_private_key_file: env.DEPLOYHUB_SSH_KEY,
            ansible_python_interpreter: 'auto_silent'
        ]]]]
        def vars = new LinkedHashMap(inputVars)
        sh 'mkdir -p ops/ansible/.runtime'
        writeFile(file: inventoryFile, text: JsonOutput.prettyPrint(JsonOutput.toJson(inventory)))
        writeFile(file: varsFile, text: JsonOutput.prettyPrint(JsonOutput.toJson(vars)))
        try {
            withEnv([
                "DEPLOYHUB_ANSIBLE_INVENTORY=${inventoryFile}",
                "DEPLOYHUB_ANSIBLE_VARS=${varsFile}",
                "DEPLOYHUB_ANSIBLE_PLAYBOOK=${env.WORKSPACE}/ops/ansible/${playbook}"
            ]) {
                sh 'ansible-playbook -i "$DEPLOYHUB_ANSIBLE_INVENTORY" "$DEPLOYHUB_ANSIBLE_PLAYBOOK" -e @"$DEPLOYHUB_ANSIBLE_VARS"'
            }
        } finally {
            sh "rm -f '${inventoryFile}' '${varsFile}'"
        }
    }
}

// Commit DeployHub's generated pipeline configuration to the selected Bitbucket branch.
def publishGeneratedFiles(Map request, Map target, String bitbucketCredentialId) {
    def branchName = target.branch?.toString()
    if (!branchName || branchName.startsWith('-') || branchName.contains('..') || !(branchName ==~ '[A-Za-z0-9_./-]{1,200}')) {
        error("Invalid deployment branch for ${target.name}.")
    }
    def repoUrl = request.project.repoUrl.toString()
    def envKey = target.name.toString().toLowerCase().replace('-', '_')
    dir("app-source/${envKey}") {
        deleteDir()
        checkout([
            $class: 'GitSCM',
            branches: [[name: "*/${branchName}"]],
            userRemoteConfigs: [[url: repoUrl, credentialsId: bitbucketCredentialId]],
            extensions: [[$class: 'CloneOption', shallow: true, depth: 1, noTags: true, honorRefspec: true]]
        ])
        if (fileExists('.env') || fileExists('.docker.env')) {
            error('The application repository contains .env or .docker.env. Remove environment secrets from Bitbucket; DeployHub supplies them from Jenkins Secret file credentials.')
        }
        def files = request.generatedFiles ?: [:]
        if (!files.Jenkinsfile || !files['.jenkins/project.yml']) error('DeployHub did not include the generated Jenkinsfile and .jenkins/project.yml.')
        sh 'mkdir -p .jenkins'
        writeFile(file: 'Jenkinsfile', text: files.Jenkinsfile.toString(), encoding: 'UTF-8')
        writeFile(file: '.jenkins/project.yml', text: files['.jenkins/project.yml'].toString(), encoding: 'UTF-8')
        withCredentials([usernamePassword(credentialsId: bitbucketCredentialId, usernameVariable: 'DEPLOYHUB_GIT_USER', passwordVariable: 'DEPLOYHUB_GIT_TOKEN')]) {
            withEnv(["DEPLOYHUB_BRANCH=${branchName}"]) {
                sh '''
                    set +x
                    askpass="$WORKSPACE/.deployhub-git-askpass"
                    trap 'rm -f "$askpass"' EXIT
                    printf '%s\\n' '#!/bin/sh' 'case "$1" in' \
                      '  *Username*) printf "%s\\n" "$DEPLOYHUB_GIT_USER" ;;' \
                      '  *Password*) printf "%s\\n" "$DEPLOYHUB_GIT_TOKEN" ;;' \
                      'esac' > "$askpass"
                    chmod 700 "$askpass"
                    export GIT_ASKPASS="$askpass"
                    export GIT_TERMINAL_PROMPT=0
                    git config user.name 'DeployHub Setup'
                    git config user.email 'deployhub@localhost'
                    git add Jenkinsfile .jenkins/project.yml
                    if ! git diff --cached --quiet; then
                      git commit -m 'Configure DeployHub delivery pipeline'
                      git push origin "HEAD:$DEPLOYHUB_BRANCH"
                    fi
                '''
            }
        }
        return pwd()
    }
}

pipeline {
    agent { label 'deployhub-ansible' }

    environment {
        DEPLOYHUB_ACTIVE_STEP = 'setup'
    }

    options {
        timestamps()
        timeout(time: 3, unit: 'HOURS')
        disableConcurrentBuilds()
        buildDiscarder(logRotator(numToKeepStr: '30'))
    }

    parameters {
        string(name: 'DEPLOYHUB_REQUEST_ID', defaultValue: '', description: 'DeployHub onboarding request id')
        string(name: 'PROJECT_NAME', defaultValue: '', description: 'Application name')
        string(name: 'STACK', defaultValue: '', description: 'Application stack')
        string(name: 'REPOSITORY_URL', defaultValue: '', description: 'Bitbucket repository URL')
        string(name: 'BITBUCKET_CREDENTIAL_ID', defaultValue: '', description: 'Jenkins credential id for the application repository')
        string(name: 'DEPLOYHUB_BASE_URL', defaultValue: '', description: 'DeployHub API base URL reachable from this Jenkins agent')
        string(name: 'DELIVERY_JENKINS_URL', defaultValue: '', description: 'Delivery Jenkins URL reachable from this Jenkins agent')
        text(name: 'REQUEST_JSON', defaultValue: '{}', description: 'Authoritative onboarding request JSON')
    }

    stages {
        stage('Validate request') {
            steps {
                script {
                    if (params.DEPLOYHUB_REQUEST_ID?.trim()) {
                        reportStep(params.DEPLOYHUB_REQUEST_ID, 'setup', 'running', 'Setup Jenkins started validating the request.')
                    }
                    if (!params.DEPLOYHUB_REQUEST_ID?.trim() || !params.REQUEST_JSON?.trim() || params.REQUEST_JSON.trim() == '{}') {
                        error('DeployHub request id and REQUEST_JSON are required.')
                    }
                    if (!params.BITBUCKET_CREDENTIAL_ID?.trim()) error('BITBUCKET_CREDENTIAL_ID is required for private Bitbucket repositories.')
                    if (!(params.BITBUCKET_CREDENTIAL_ID ==~ /[A-Za-z0-9_.-]{1,128}/)) error('BITBUCKET_CREDENTIAL_ID contains unsupported characters.')

                    def request = new JsonSlurperClassic().parseText(params.REQUEST_JSON)
                    if (request.requestId != params.DEPLOYHUB_REQUEST_ID) error('REQUEST_JSON requestId does not match the Jenkins parameter.')
                    if (!request.project?.name || !request.project?.repoUrl || !request.environments) error('Request must contain project details and at least one environment.')
                    if (request.project.stack == 'docker') error('Generic Docker deployments need a dedicated Ansible role before they can run live.')
                    if (!(request.project.stack in ['php-laravel', 'nodejs', 'java', 'wordpress'])) error("Unsupported live stack '${request.project.stack}'.")

                    env.DEPLOYHUB_REQUEST_ID = params.DEPLOYHUB_REQUEST_ID
                    env.DEPLOYHUB_FOLDER = slug(request.project.name.toString())
                    currentBuild.description = "${request.project.name} · ${request.environments.collect { it.name }.join(', ')}"
                    reportStep(params.DEPLOYHUB_REQUEST_ID, 'repo', 'running', 'Publishing generated Jenkins configuration to application branches.')

                    def sourcePaths = [:]
                    request.environments.each { target ->
                        if (!(target.name in ['QA', 'UAT', 'PROD', 'QA-SAAS'])) error("Unsupported environment '${target.name}'.")
                        if (!target.host || !target.vmId || !target.agentLabel || !target.ansibleVars) error("Environment ${target.name} is missing VM or Ansible details.")
                        if (!target.agentLabel?.toString()?.trim()) error("Environment ${target.name} must include its Jenkins agent label and matching SSH credential id.")
                        sourcePaths[target.name.toString()] = publishGeneratedFiles(request, target, params.BITBUCKET_CREDENTIAL_ID)
                    }
                    env.DEPLOYHUB_SOURCE_PATHS = JsonOutput.toJson(sourcePaths)
                    reportStep(params.DEPLOYHUB_REQUEST_ID, 'repo', 'done', 'Generated Jenkinsfile and project configuration are committed to the selected branches.')
                }
            }
        }

        stage('Provision target environments') {
            steps {
                script {
                    def request = new JsonSlurperClassic().parseText(params.REQUEST_JSON)
                    def sourcePaths = new JsonSlurperClassic().parseText(env.DEPLOYHUB_SOURCE_PATHS)
                    reportStep(params.DEPLOYHUB_REQUEST_ID, 'vm', 'running', 'Running Ansible for selected target environments.')
                    request.environments.each { target ->
                        def vars = new LinkedHashMap(target.ansibleVars as Map)
                        vars.deployment_source_path = sourcePaths[target.name.toString()]
                        runAnsible(target, vars, 'project-setup.yml')
                    }
                    reportStep(params.DEPLOYHUB_REQUEST_ID, 'vm', 'done', 'Ansible completed for all selected environments.')
                }
            }
        }

        stage('Wait for target VM agents') {
            steps {
                script {
                    def request = new JsonSlurperClassic().parseText(params.REQUEST_JSON)
                    reportStep(params.DEPLOYHUB_REQUEST_ID, 'agent', 'running', 'Waiting for target VM agents on this Jenkins controller.')
                    request.environments.each { target ->
                        if (target.vmSetup == 'new') {
                            input message: "Register '${target.agentLabel}' as a Jenkins SSH agent for ${target.host}, then continue.", ok: 'Agent registered'
                        }
                        waitForAgent(target.agentLabel.toString())
                    }
                    reportStep(params.DEPLOYHUB_REQUEST_ID, 'agent', 'done', 'All selected target VM agents are online.')
                }
            }
        }

        stage('Create application Jenkins jobs') {
            steps {
                script {
                    reportStep(params.DEPLOYHUB_REQUEST_ID, 'pipeline', 'running', 'Creating application jobs on this Jenkins controller.')
                    build job: 'deployhub-delivery-seed',
                        parameters: [
                            text(name: 'REQUEST_JSON', value: params.REQUEST_JSON),
                            string(name: 'BITBUCKET_CREDENTIAL_ID', value: params.BITBUCKET_CREDENTIAL_ID)
                        ],
                        wait: true,
                        propagate: true
                    reportStep(params.DEPLOYHUB_REQUEST_ID, 'pipeline', 'done', 'Application Jenkins jobs are configured.')
                }
            }
        }

        stage('Run first deployment') {
            steps {
                script {
                    def request = new JsonSlurperClassic().parseText(params.REQUEST_JSON)
                    reportStep(params.DEPLOYHUB_REQUEST_ID, 'deploy', 'running', 'Triggering the first application build for each environment.')
                    request.environments.each { target ->
                        def name = "${env.DEPLOYHUB_FOLDER}-${target.name}"
                        triggerAndWait(env.DEPLOYHUB_FOLDER, name)
                    }
                    reportStep(params.DEPLOYHUB_REQUEST_ID, 'deploy', 'done', 'All first deployment builds completed successfully.')
                }
            }
        }

        stage('Verify application responses') {
            steps {
                script {
                    def request = new JsonSlurperClassic().parseText(params.REQUEST_JSON)
                    reportStep(params.DEPLOYHUB_REQUEST_ID, 'verify', 'running', 'Checking each application virtual host from its target VM.')
                    request.environments.each { target ->
                        runAnsible(target, new LinkedHashMap(target.ansibleVars as Map), 'verify-http.yml')
                    }
                    reportStep(params.DEPLOYHUB_REQUEST_ID, 'verify', 'done', 'Every target returned HTTP 200 for its application virtual host.')
                }
            }
        }
    }

    post {
        failure {
            script {
                def requestId = params.DEPLOYHUB_REQUEST_ID?.trim()
                if (requestId) {
                    try {
                        def failedStep = env.DEPLOYHUB_ACTIVE_STEP ?: 'verify'
                        reportStep(requestId, failedStep, 'failed', 'Setup pipeline failed. Inspect the Jenkins console for the failing stage.')
                    } catch (Exception callbackError) {
                        echo 'Could not send failure status to DeployHub. Check the callback credential and API URL.'
                    }
                }
            }
        }
    }
}
