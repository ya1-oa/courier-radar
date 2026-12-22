select cron.schedule('radar-active-minute','* * * * *','select radar_private.tick(false)');
