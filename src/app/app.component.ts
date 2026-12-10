import { Component } from '@angular/core';
import { RentVsPurchaseComponent } from './rent-vs-purchase/rent-vs-purchase.component';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RentVsPurchaseComponent],
  templateUrl: './app.component.html',
  styleUrl: './app.component.scss',
})
export class AppComponent {
  title = 'financial-planning';
}
