import { Controller, Get, Module, ServiceUnavailableException } from '@nestjs/common';
import { Database, DatabaseModule } from './database.module';
import { ProjectsModule } from './projects.module';
import { IntegrationsModule } from './integrations.module';
import { CatalogModule } from './catalog.module';
import { BimModule } from './bim.module';
import { WorkflowModule } from './workflow.module';
import { SiteModule } from './site.module';
import { ConstructionTasksModule } from './construction-tasks.module';
import { MaterialsModule } from './materials.module';
import { MaterialsOverviewController } from './materials-overview.controller';
import { WorkbenchModule } from './workbench.module';
import { AccessModule } from './access.module';
import { StockModule } from './stock.module';
import { SiteActivityModule } from './site-activity.module';
import { ProjectDrillController } from './project-drill.controller';
import { SitePlanController } from './site-plan.controller';
import { SmartDashboardModule } from './smart-dashboard.module';

@Controller('health')
class HealthController {
  constructor(private readonly database: Database) {}

  @Get()
  async health() {
    try {
      await this.database.$queryRaw`SELECT 1`;
      return { status: 'ok', database: 'postgresql' };
    } catch {
      throw new ServiceUnavailableException({ status: 'unavailable', database: 'unreachable' });
    }
  }
}

@Module({
  imports: [DatabaseModule, ProjectsModule, IntegrationsModule, CatalogModule, BimModule, WorkflowModule, SiteModule, ConstructionTasksModule, MaterialsModule, WorkbenchModule, AccessModule, StockModule, SiteActivityModule, SmartDashboardModule],
  controllers: [HealthController, MaterialsOverviewController, SitePlanController, ProjectDrillController],
})
export class AppModule {}



