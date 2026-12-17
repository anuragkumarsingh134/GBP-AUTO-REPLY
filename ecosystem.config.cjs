module.exports = {
  apps: [
    {
      name: 'gbp-review-responder',
      script: './index.js',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '256M',
      time: true,
      env: {
        NODE_ENV: 'production',
      },
    },
  ],
};
